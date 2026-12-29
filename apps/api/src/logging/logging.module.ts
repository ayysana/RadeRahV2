import { Module } from "@nestjs/common";
import { LoggerModule as PinoLoggerModule } from "nestjs-pino";
import { AppConfigService } from "../config/index.js";
import { isLoggableUrl, requestLogLevel } from "../common/logging.js";

/**
 * Structured JSON request logging (pino → stdout): one line per request with its correlation id.
 * Serializers deliberately omit headers, cookies, bodies and query strings (PII/secrets never logged).
 */
@Module({
  imports: [
    PinoLoggerModule.forRootAsync({
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => ({
        pinoHttp: {
          level: config.isTest ? "silent" : config.logLevel,
          serializers: {
            req: (req) => ({
              id: req.id,
              method: req.method,
              // path only — query strings may contain search terms or tokens
              url: (req.url ?? "").split("?")[0],
              remoteAddress: req.remoteAddress,
            }),
            res: (res) => ({ statusCode: res.statusCode }),
          },
          autoLogging: {
            ignore: (req) => !isLoggableUrl(req.url),
          },
          customLogLevel: (_req, res, err) => requestLogLevel(res.statusCode, !!err),
        },
      }),
    }),
  ],
  exports: [PinoLoggerModule],
})
export class LoggingModule {}
