export {};
switch (process.argv[2]) {
  case undefined:
    await import("./main");
    break;
  case "healthcheck":
    await import("../docker/healthcheck");
    break;
  default:
    await import("./cli");
}
