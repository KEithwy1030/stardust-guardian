// 广告 SDK 适配层（DESIGN-V2 §7.2）：CrazyGames / Poki / 无广告三态。
// 两个变现点：激励视频复活、结算双倍星尘。无广告环境按钮改为分享战绩图。
// TODO(接入): CrazyGames SDK 需在 index.html 引入 SDK 脚本并 init 后，
//   window.CrazyGames.SDK.ad.requestAd('rewarded', callbacks) 才可用；
//   Poki 需 PokiSDK.init() 后 PokiSDK.rewardedBreak()。
//   当前为占位实现：检测到 SDK 全局则走真实调用，否则返回 false 走分享兜底。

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

/** 无广告环境的兜底：生成战绩卡 PNG 并触发下载，同时返回一句话文本。 */
export function shareResultCard(data: ShareCardData): string {
  const text =
    `《星尘守卫》${data.difficultyName}难度 · ${data.characterName} · ` +
    `${data.victory ? '击杀星蚀巨像，星尘未熄！' : `存活 ${data.timeText}`}` +
    ` · 击杀 ${data.kills} · Lv.${data.level} · 构筑：${data.buildText}`;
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
    g.fillText('星尘守卫', 450, 130);
    g.fillStyle = data.victory ? '#ffd75d' : '#eaf6ff';
    g.font = '900 54px "Noto Sans SC",sans-serif';
    g.fillText(data.victory ? '★ 星尘未熄 ★' : `存活 ${data.timeText}`, 450, 240);
    g.fillStyle = '#eaf6ff';
    g.font = '700 34px "Noto Sans SC",sans-serif';
    g.fillText(`${data.difficultyName}难度 · ${data.characterName} · 击杀 ${data.kills} · Lv.${data.level}`, 450, 320);
    g.fillStyle = '#9db8d6';
    g.font = '700 28px "Noto Sans SC",sans-serif';
    g.fillText(data.buildText, 450, 390);
    g.fillStyle = '#ffd75d';
    g.font = '700 26px "Noto Sans SC",sans-serif';
    g.fillText('你能撑到 8:00 击杀星蚀巨像吗？', 450, 470);
    const a = document.createElement('a');
    a.href = c.toDataURL('image/png');
    a.download = 'stardust-guardian-result.png';
    a.click();
  } catch {
    /* canvas 不可用时只返回文本 */
  }
  return text;
}
