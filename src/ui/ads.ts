// 广告 SDK 适配层（DESIGN-V2 §7.2）：CrazyGames / Poki / 无广告三态。
// 两个变现点：激励视频复活、结算双倍星尘。无广告环境走真分享闭环：
// navigator.share 成功 / 剪贴板复制成功 / 手动复制确认后才发奖，
// 取消分享不发奖；战绩卡 PNG 只是独立下载，不作为发奖条件。
// TODO(接入): CrazyGames SDK 需在 index.html 引入 SDK 脚本并 init 后，
//   window.CrazyGames.SDK.ad.requestAd('rewarded', callbacks) 才可用；
//   Poki 需 PokiSDK.init() 后 PokiSDK.rewardedBreak()。
//   当前为占位实现：检测到 SDK 全局则走真实调用，否则返回 false 走分享兜底。

import { buildShareTextI18n, getLang } from './i18n';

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

export interface ShareCardData {
  victory: boolean;
  timeText: string;
  kills: number;
  level: number;
  buildText: string;
  difficultyName: string;
  characterName: string;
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

/** 独立下载战绩卡 PNG。不发奖、不算分享。 */
export function downloadResultCard(data: ShareCardData): void {
  try {
    const c = document.createElement('canvas');
    c.width = 900;
    c.height = 540;
    const g = c.getContext('2d')!;
    const grad = g.createLinearGradient(0, 0, 900, 540);
    grad.addColorStop(0, '#0a1030');
    grad.addColorStop(1, '#2a1e5c');
    g.fillStyle = grad;
    g.fillRect(0, 0, 900, 540);
    // 星点
    for (let i = 0; i < 160; i++) {
      g.fillStyle = `rgba(255,255,255,${0.25 + Math.random() * 0.75})`;
      const r = Math.random() * 2 + 0.5;
      g.beginPath();
      g.arc(Math.random() * 900, Math.random() * 540, r, 0, Math.PI * 2);
      g.fill();
    }
    g.textAlign = 'center';
    g.fillStyle = '#6ee7ff';
    g.font = '900 84px "HuangYou","Noto Sans SC",sans-serif';
    g.fillText(getLang() === 'zh' ? '星尘守卫' : 'STARDUST GUARDIAN', 450, 130);
    g.fillStyle = data.victory ? '#ffd75d' : '#eaf6ff';
    g.font = '900 54px "Noto Sans SC",sans-serif';
    g.fillText(data.victory ? (getLang() === 'zh' ? '★ 星尘未熄 ★' : '★ STARDUST ENDURES ★') : (getLang() === 'zh' ? `存活 ${data.timeText}` : `Survived ${data.timeText}`), 450, 240);
    g.fillStyle = '#eaf6ff';
    g.font = '700 34px "Noto Sans SC",sans-serif';
    g.fillText(getLang() === 'zh' ? `${data.difficultyName}难度 · ${data.characterName} · 击杀 ${data.kills} · Lv.${data.level}` : `${data.difficultyName} · ${data.characterName} · ${data.kills} kills · Lv.${data.level}`, 450, 320);
    g.fillStyle = '#9db8d6';
    g.font = '700 28px "Noto Sans SC",sans-serif';
    g.fillText(data.buildText, 450, 390);
    g.fillStyle = '#ffd75d';
    g.font = '700 26px "Noto Sans SC",sans-serif';
    g.fillText(getLang() === 'zh' ? '你能撑到 8:00 击杀星蚀巨像吗？' : 'Can you survive to 8:00 and kill the Eclipse Colossus?', 450, 455);
    g.fillStyle = '#9db8d6';
    g.font = '700 22px "Noto Sans SC",sans-serif';
    g.fillText(GAME_URL, 450, 495);
    const a = document.createElement('a');
    a.href = c.toDataURL('image/png');
    a.download = 'stardust-guardian-result.png';
    a.click();
  } catch {
    /* canvas 不可用时静默失败，下载不影响任何发奖判定 */
  }
}
