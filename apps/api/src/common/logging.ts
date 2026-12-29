/** Paths that are never request-logged (health probes would flood the log stream). */
export const LOG_IGNORED_PATHS = new Set(["/api/v1/health", "/api/v1/health/ready"]);

export const isLoggableUrl = (url?: string): boolean => !url || !LOG_IGNORED_PATHS.has(url.split("?")[0]);

/** Request line severity: errors and 5xx → error; everything else info (2xx success lines stay info). */
export const requestLogLevel = (statusCode: number, hasError: boolean): "error" | "info" =>
  hasError || statusCode >= 500 ? "error" : "info";
