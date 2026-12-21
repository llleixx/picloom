import { FileInfo, FileType } from "basic-ftp";
import * as parseListDOS from "basic-ftp/dist/parseListDOS";
import * as parseListMLSD from "basic-ftp/dist/parseListMLSD";
import * as parseListUnix from "basic-ftp/dist/parseListUnix";
import { PluginError } from "@picloom/plugin-sdk";

interface ListParserModule {
  testLine(line: string): boolean;
  parseLine(line: string): FileInfo | undefined;
  transformList(files: FileInfo[]): FileInfo[];
}

const dosParser = parseListDOS as ListParserModule;
const unixParser = parseListUnix as ListParserModule;
const mlsdParser = parseListMLSD as ListParserModule;

const unknownSizeEntries = new WeakSet<FileInfo>();

export function hasKnownFileSize(entry: FileInfo): boolean {
  return !unknownSizeEntries.has(entry);
}

const RE_UNIX_EXT_ATTR =
  /^([\s\d]*[bcdelfmpSs-][r-][w-][xsStTL-][r-][w-][xsStTL-][r-][w-][xsStTL-]?)[@.](?=\s*\d+\s)/;

function normalizeUnixLine(line: string): string {
  return line.replace(RE_UNIX_EXT_ATTR, "$1+");
}

const unixCompatParser: ListParserModule = {
  testLine(line: string): boolean {
    return unixParser.testLine(normalizeUnixLine(line));
  },
  parseLine(line: string): FileInfo | undefined {
    return unixParser.parseLine(normalizeUnixLine(line));
  },
  transformList(files: FileInfo[]): FileInfo[] {
    return unixParser.transformList(files);
  },
};

const PARSERS: readonly ListParserModule[] = [
  dosParser,
  unixCompatParser,
  mlsdParser,
];

function isUnixTotalHeader(line: string): boolean {
  return /^total\s+\d+\s*$/i.test(line.trim());
}

function isIgnorableDotLine(line: string, parser: ListParserModule): boolean {
  if (parser === mlsdParser) {
    const space = line.indexOf(" ");
    if (space === -1) return false;
    const factsRaw = line.slice(0, space);
    const name = line.slice(space + 1);
    if (name === "." || name === "..") return true;
    for (const fact of factsRaw.split(";")) {
      const eq = fact.indexOf("=");
      if (eq === -1) continue;
      const k = fact.slice(0, eq).toLowerCase();
      const v = fact.slice(eq + 1).toLowerCase();
      if (k === "type" && (v === "cdir" || v === "pdir")) return true;
    }
    return false;
  }
  if (parser === dosParser) {
    return /\s(?:\.|\.\.)$/.test(line);
  }
  // Unix parser ignores "." and ".." entries
  const normalized = normalizeUnixLine(line);
  return unixParser.testLine(normalized) && /\s(?:\.|\.\.)$/.test(normalized);
}

function mlsdHasExplicitSize(line: string): boolean {
  const space = line.indexOf(" ");
  if (space === -1) return false;
  const factsRaw = line.slice(0, space);
  for (const fact of factsRaw.split(";")) {
    const eq = fact.indexOf("=");
    if (eq === -1) continue;
    const key = fact.slice(0, eq).toLowerCase();
    const val = fact.slice(eq + 1);
    if (key === "size") {
      if (!/^\d+$/.test(val) || !Number.isSafeInteger(Number(val))) {
        throw new PluginError(
          "INVALID_DATA",
          "FTP MLSD entry contains an invalid size fact",
          { retryable: false },
        );
      }
      return true;
    }
  }
  return false;
}

function assertValidEntryName(name: string): void {
  if (
    !name ||
    name.includes("/") ||
    name.includes("\\") ||
    /[\x00-\x1f\x7f]/.test(name)
  ) {
    throw new PluginError(
      "INVALID_DATA",
      "FTP server returned an invalid directory entry name",
      { retryable: false },
    );
  }
}

export function parseStrictFtpList(rawList: string): FileInfo[] {
  const rawLines = rawList.split(/\r?\n/).filter((line) => line.trim() !== "");
  const lines = rawLines.filter((line) => !isUnixTotalHeader(line));
  if (lines.length === 0) return [];

  const sample = lines[lines.length - 1]!;
  const parser = PARSERS.find((candidate) => candidate.testLine(sample));
  if (!parser) {
    throw new PluginError(
      "INVALID_DATA",
      "Unsupported or unparseable FTP directory listing format",
      { retryable: false },
    );
  }

  const parsed: FileInfo[] = [];
  for (const line of lines) {
    const info = parser.parseLine(line);
    if (info === undefined) {
      if (isIgnorableDotLine(line, parser)) continue;
      throw new PluginError(
        "INVALID_DATA",
        "FTP directory listing contains an unparseable entry",
        { retryable: false },
      );
    }
    if (parser === mlsdParser && info.type === FileType.File) {
      if (!mlsdHasExplicitSize(line)) {
        unknownSizeEntries.add(info);
      }
    }
    parsed.push(info);
  }

  if (parser === mlsdParser) {
    // RFC 3659 Errata 1500: some servers emit a companion target entry with `name` containing `/`
    // sharing `uniqueID` with an `OS.unix=symlink` entry. Only allow `/` on such companion targets
    // (which `transformList` drops), and reject `/` on actual directory entries.
    const symlinkUniqueIds = new Set<string>();
    for (const item of parsed) {
      if (item.type === FileType.SymbolicLink && item.uniqueID !== undefined) {
        symlinkUniqueIds.add(item.uniqueID);
      }
    }
    for (const item of parsed) {
      const isCompanionTarget =
        item.name.includes("/") &&
        item.type !== FileType.SymbolicLink &&
        item.uniqueID !== undefined &&
        symlinkUniqueIds.has(item.uniqueID);
      if (!isCompanionTarget) {
        assertValidEntryName(item.name);
      }
    }
  } else {
    for (const item of parsed) {
      assertValidEntryName(item.name);
    }
  }

  const transformed = parser.transformList(parsed);
  for (const item of transformed) {
    assertValidEntryName(item.name);
  }
  return transformed;
}
