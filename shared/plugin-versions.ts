import { manualProcessing } from "./processing";
import type { PackageView, PluginUsage } from "./config";

function compareIdentifiers(a: string, b: string): number {
  const numericA = /^\d+$/.test(a);
  const numericB = /^\d+$/.test(b);
  if (numericA !== numericB) return numericA ? -1 : 1;
  if (numericA && a.length !== b.length) return a.length - b.length;
  return a < b ? -1 : a > b ? 1 : 0;
}

export function comparePluginVersions(a: string, b: string): number {
  const [coreA, ...suffixA] = a.split("+")[0]!.split("-");
  const [coreB, ...suffixB] = b.split("+")[0]!.split("-");
  const partsA = coreA!.split(".");
  const partsB = coreB!.split(".");
  for (let i = 0; i < 3; i++) {
    const order = compareIdentifiers(partsA[i]!, partsB[i]!);
    if (order) return order;
  }
  if (!suffixA.length || !suffixB.length)
    return Number(!suffixA.length) - Number(!suffixB.length);
  const preA = suffixA.join("-").split(".");
  const preB = suffixB.join("-").split(".");
  for (let i = 0; i < Math.min(preA.length, preB.length); i++) {
    const order = compareIdentifiers(preA[i]!, preB[i]!);
    if (order) return order;
  }
  return preA.length - preB.length;
}

export function isPluginUpgradeTarget(target: PackageView, usage: PluginUsage) {
  const { manifest } = target;
  return (
    target.status === "loaded" &&
    target.source === "external" &&
    comparePluginVersions(target.version, usage.version) > 0 &&
    (!usage.stage || !!target.supportedStages?.includes(usage.stage)) &&
    (usage.ownerType !== "preset" || !!manualProcessing(manifest))
  );
}
