// 广告 SDK 适配层（DESIGN-V2 §7.2）：CrazyGames / Poki / 无广告三态。
// 两个变现点：激励视频复活、结算双倍星尘。无广告环境走真分享闭环：
// navigator.share 成功 / 剪贴板复制成功 / 手动复制确认后才发奖，
// 取消分享不发奖；战绩卡 PNG 只是独立下载，不作为发奖条件。
// TODO(接入): CrazyGames SDK 需在 index.html 引入 SDK 脚本并 init 后，
//   window.CrazyGames.SDK.ad.requestAd('rewarded', callbacks) 才可用；
//   Poki 需 PokiSDK.init() 后 PokiSDK.rewardedBreak()。
//   当前为占位实现：检测到 SDK 全局则走真实调用，否则返回 false 走分享兜底。

import { buildShareTextI18n, getLang } from './i18n';
import { downloadShareCard, type ShareCardData } from './sharecard';

export type { ShareCardData } from './sharecard';

export type AdKind = 'revive' | 'double';
export type AdEnv = 'crazygames' | 'poki' | 'none';

interface CrazyGamesGlobal {
  SDK?: {
    ad?: {
      requestAd?: (
        type: string,
        callbacks: {
          adStarted?: () => void;
          adFinished?: () => void;
          adError?: (err: unknown) => void;
        },
      ) => void;
    };
  };
}

interface PokiGlobal {
  rewardedBreak?: () => Promise<boolean>;
}

export function adEnvironment(): AdEnv {
  const w = window as unknown as { CrazyGames?: CrazyGamesGlobal; PokiSDK?: PokiGlobal };
  if (w.CrazyGames?.SDK?.ad?.requestAd) return 'crazygames';
  if (w.PokiSDK?.rewardedBreak) return 'poki';
  return 'none';
}

export function adsAvailable(): boolean {
  return adEnvironment() !== 'none';
}

/** 播放激励视频，resolve(true) = 看完发奖。无广告环境 resolve(false)。 */
export function showRewardedAd(_kind: AdKind): Promise<boolean> {
  const env = adEnvironment();
  const w = window as unknown as { CrazyGames?: CrazyGamesGlobal; PokiSDK?: PokiGlobal };
  if (env === 'crazygames') {
    return new Promise((resolve) => {
      try {
        w.CrazyGames!.SDK!.ad!.requestAd!('rewarded', {
          adFinished: () => resolve(true),
          adError: () => resolve(false),
        });
      } catch {
        resolve(false);
      }
    });
  }
  if (env === 'poki') {
    return w.PokiSDK!.rewardedBreak!().catch(() => false);
  }
  return Promise.resolve(false);
}

export const GAME_URL = 'https://keithwy1030.github.io/stardust-guardian/';

/** 分享文案：击杀/存活/等级/构筑 + 游戏链接。 */
export function buildShareText(data: ShareCardData): string {
  return buildShareTextI18n(data, GAME_URL);
}

export type ShareOutcome = 'shared' | 'copied' | 'cancelled' | 'manual';

/**
 * 真分享：优先 Web Share，成功 resolve 才算分享；
 * 用户取消（AbortError）返回 cancelled，不发奖、可重试；
 * 不支持 Web Share 时复制文案+链接到剪贴板，复制成功才算；
 * 剪贴板也失败返回 manual，由调用方弹手动复制框，确认后才算。
 */
export async function shareResultText(data: ShareCardData): Promise<ShareOutcome> {
  const text = buildShareText(data);
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ title: getLang() === 'zh' ? '星尘守卫' : 'Stardust Guardian', text, url: GAME_URL });
      return 'shared';
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return 'cancelled';
      // 其他分享错误（如平台不支持该载荷）落到剪贴板兜底
    }
  }
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return 'copied';
    } catch {
      return 'manual';
    }
  }
  return 'manual';
}

/** 兼容旧调用（main.ts）：只返回文案，不再自动下载——下载是独立按钮的事。 */
export function shareResultCard(data: ShareCardData): string {
  return buildShareText(data);
}

/** 独立下载战绩卡 PNG（绘制在 sharecard.ts）。不发奖、不算分享。 */
export function downloadResultCard(data: ShareCardData): void {
  void downloadShareCard(data, GAME_URL).catch(() => {
    /* canvas/图片不可用时静默失败，下载不影响任何发奖判定 */
  });
}
