import { Inject, Injectable, Logger, type OnModuleDestroy } from "@nestjs/common";
import { AppConfigService } from "../config/index.js";
import {
  MockSpotProvider,
  PanelSpotProvider,
  type SpotDevices,
  type SpotLicenceInput,
  type SpotOperationResult,
  type SpotProvider,
} from "./spotplayer.providers.js";

type EnvHolder = Pick<AppConfigService, "env">;

/** Name of the cookie-sync endpoint on this site (the web player calls it to refresh its session cookie). */
export const SPOTX_PATH = "/api/v1/spotx";
/** Cookie the SpotPlayer web player keeps on our origin (renamed from SpotPlayer's default `X`). */
export const SPOT_COOKIE_NAME = "raderah_sp";

/**
 * Chooses the SpotPlayer provider from the environment and performs the web player's cookie sync.
 * The mock provider exists for development/tests only; production configuration refuses it.
 */
@Injectable()
export class SpotPlayerService implements OnModuleDestroy {
  readonly provider: SpotProvider;
  /** licence device counters handed to SpotPlayer on create/restore: web player devices only */
  readonly devices: SpotDevices;
  /** counters that block every device — the documented way to take a licence out of service */
  readonly blockingDevices: SpotDevices = { p0: 0, p1: 0, p2: 0, p3: 0, p4: 0, p5: 0, p6: 0 };
  private readonly appUrl: string;
  private readonly timeoutMs: number;
  private readonly logger = new Logger(SpotPlayerService.name);

  constructor(@Inject(AppConfigService) config: EnvHolder) {
    const env = config.env;
    this.devices = { p6: env.SPOTPLAYER_WEB_DEVICES };
    this.appUrl = env.SPOTPLAYER_APP_URL;
    this.timeoutMs = env.SPOTPLAYER_TIMEOUT_MS;
    this.provider =
      env.SPOTPLAYER_PROVIDER === "panel"
        ? new PanelSpotProvider(
            {
              apiKey: env.SPOTPLAYER_API_KEY,
              panelUrl: env.SPOTPLAYER_PANEL_URL,
              timeoutMs: env.SPOTPLAYER_TIMEOUT_MS,
              test: env.SPOTPLAYER_TEST_MODE,
            },
          )
        : new MockSpotProvider();
  }

  createLicence(input: SpotLicenceInput): Promise<SpotOperationResult> {
    return this.provider.createLicence(input, this.devices);
  }

  blockLicence(remoteId: string): Promise<SpotOperationResult> {
    return this.provider.setDevices(remoteId, this.blockingDevices);
  }

  restoreLicence(remoteId: string): Promise<SpotOperationResult> {
    return this.provider.setDevices(remoteId, this.devices);
  }

  get mock(): MockSpotProvider | null {
    return this.provider.name === "mock" ? (this.provider as MockSpotProvider) : null;
  }

  /**
   * Web player cookie sync (https://spotplayer.ir/help/api → "web player"): forwards the browser's
   * current `X` cookie to app.spotplayer.ir with a HEAD request and returns the fresh value.
   * The mock provider never talks to SpotPlayer → null.
   */
  async syncCookie(current: string): Promise<string | null> {
    if (this.provider.name !== "panel") return null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await fetch(`${this.appUrl}/`, {
        method: "HEAD",
        headers: { Cookie: `X=${current}` },
        signal: controller.signal,
        redirect: "error",
      });
      const setCookie = res.headers.getSetCookie?.() ?? [];
      const hit = setCookie.join("").match(/X=([a-f0-9]+);/);
      if (!hit) {
        this.logger.warn(`spotplayer cookie sync: unexpected answer (HTTP ${res.status})`);
        return null;
      }
      return hit[1]!;
    } catch (e) {
      this.logger.warn(`spotplayer cookie sync failed: ${(e as { name?: string }).name === "AbortError" ? "timeout" : "network"}`);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  onModuleDestroy(): void {
    // providers are stateless
  }
}
