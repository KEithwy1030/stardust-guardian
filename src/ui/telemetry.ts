// 埋点（DESIGN-V2 §7.1）：11 类事件，sendBeacon 批量发送，离线队列补发。
// 端点未定前事件进本地队列持久化，不静默丢弃；端点定下后改 TELEMETRY_ENDPOINT 一处。

/** 埋点端点配置（唯一配置处）。部署 Cloudflare Worker + D1 后填入完整 URL。 */
export const TELEMETRY_ENDPOINT = '';
export const GAME_VERSION = '2.0.0';

export type TelemetryEventType =
  | 'session_start'
  | 'run_start'
  | 'level_choice'
  | 'chest_open'
  | 'elite_kill'
  | 'boss_reach'
  | 'boss_kill'
  | 'run_end'
  | 'unlock'
  | 'shop_buy'
  | 'ad_offer'
  | 'ad_complete'
  | 'd1_return';

interface QueuedEvent {
  type: TelemetryEventType;
  ts: number;
  deviceId: string;
  version: string;
  data: Record<string, unknown>;
}

const QUEUE_KEY = 'stardust-guardian:telemetry-queue';
const QUEUE_CAP = 500;
const BATCH_SIZE = 50;

export class Telemetry {
  private queue: QueuedEvent[] = [];
  private flushTimer = 0;

  constructor(private deviceId: string) {
    try {
      const raw = localStorage.getItem(QUEUE_KEY);
      if (raw) this.queue = JSON.parse(raw) as QueuedEvent[];
    } catch {
      this.queue = [];
    }
    // 页面隐藏/关闭时尽量发走
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.flush(true);
    });
    window.addEventListener('pagehide', () => this.flush(true));
    this.flush();
  }

  track(type: TelemetryEventType, data: Record<string, unknown> = {}): void {
    this.queue.push({ type, ts: Date.now(), deviceId: this.deviceId, version: GAME_VERSION, data });
    if (this.queue.length > QUEUE_CAP) this.queue.splice(0, this.queue.length - QUEUE_CAP);
    this.persist();
    if (this.queue.length >= BATCH_SIZE) this.flush();
    else this.scheduleFlush();
  }

  private scheduleFlush(): void {
    if (this.flushTimer) return;
    this.flushTimer = window.setTimeout(() => {
      this.flushTimer = 0;
      this.flush();
    }, 15000);
  }

  private persist(): void {
    try {
      localStorage.setItem(QUEUE_KEY, JSON.stringify(this.queue));
    } catch {
      /* 存储不可用时保留内存队列 */
    }
  }

  /** 发送一批；端点未配置则只排队不丢弃。失败保留队列下次重试。 */
  flush(sync = false): void {
    if (!TELEMETRY_ENDPOINT || this.queue.length === 0) return;
    const batch = this.queue.slice(0, BATCH_SIZE);
    const body = JSON.stringify({ events: batch });
    let sent = false;
    try {
      if (navigator.sendBeacon) {
        sent = navigator.sendBeacon(
          TELEMETRY_ENDPOINT,
          new Blob([body], { type: 'application/json' }),
        );
      }
    } catch {
      sent = false;
    }
    if (sent) {
      this.queue.splice(0, batch.length);
      this.persist();
      if (this.queue.length > 0 && !sync) this.scheduleFlush();
      return;
    }
    // sendBeacon 不可用/失败：fetch keepalive 兜底，失败静默留队
    fetch(TELEMETRY_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
    })
      .then((res) => {
        if (res.ok) {
          this.queue.splice(0, batch.length);
          this.persist();
        }
      })
      .catch(() => {
        /* 离线：队列已持久化，下次打开补发 */
      });
  }

  get pendingCount(): number {
    return this.queue.length;
  }
}

export function detectSource(): string {
  const host = location.hostname;
  if (host.includes('itch')) return 'itch';
  if (host.includes('crazygames')) return 'crazygames';
  if (host.includes('poki')) return 'poki';
  return 'direct';
}

export function detectPlatform(): string {
  return window.innerWidth <= 700 || 'ontouchstart' in window ? 'mobile' : 'desktop';
}
