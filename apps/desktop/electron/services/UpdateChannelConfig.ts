/**
 * UpdateChannelConfig - the release channel the user picked in
 * Preferences > Updates (Stable / Beta / Alpha). Lives at
 * `{userData}/updates/config.json`.
 *
 * Unset (the default) means Stable, whatever build is installed: a beta build
 * nobody switched to Beta is offered the next stable release, not more betas.
 * Testers opt in by picking Beta or Alpha.
 *
 * Both the check (`UpdateCheckService`) and the installer
 * (`UpdateInstallService`) read {@link updateChannelForChecks}, so they agree on
 * which releases are on offer.
 *
 * Sync fs mirrors `NetworkConfig`: the file is tiny and written only when the
 * user changes the setting.
 */

import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import log from 'electron-log';

/** The channels the picker offers, most conservative first. */
export const UPDATE_CHANNELS = ['stable', 'beta', 'alpha'] as const;
export type UpdateChannel = (typeof UPDATE_CHANNELS)[number];

export function isUpdateChannel(value: unknown): value is UpdateChannel {
  return typeof value === 'string' && (UPDATE_CHANNELS as readonly string[]).includes(value);
}

interface UpdateConfigShape {
  channel?: UpdateChannel;
}

export class UpdateChannelConfig {
  /** Empty when userData cannot be resolved (headless tests): the choice is then kept in memory only. */
  private readonly filePath: string;
  private cached: UpdateConfigShape;

  constructor(configPath?: string) {
    this.filePath = configPath ?? userDataConfigPath();
    this.cached = this.load();
  }

  private load(): UpdateConfigShape {
    if (!this.filePath) return {};
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as { channel?: unknown };
      return isUpdateChannel(parsed.channel) ? { channel: parsed.channel } : {};
    } catch {
      return {};
    }
  }

  /** The user's pick, or undefined when they never chose (follow the install). */
  getChannel(): UpdateChannel | undefined {
    return this.cached.channel;
  }

  setChannel(channel: UpdateChannel): void {
    this.cached = { ...this.cached, channel };
    if (!this.filePath) return;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.cached, null, 2), 'utf-8');
    } catch (err) {
      log.error('[update] failed to persist channel:', err);
    }
  }
}

function userDataConfigPath(): string {
  try {
    return path.join(app.getPath('userData'), 'updates', 'config.json');
  } catch {
    return '';
  }
}

let instance: UpdateChannelConfig | null = null;

export function getUpdateChannelConfig(): UpdateChannelConfig {
  instance ??= new UpdateChannelConfig();
  return instance;
}

/** The channel used until the user picks one. */
export const DEFAULT_UPDATE_CHANNEL: UpdateChannel = 'stable';

/** The channel in effect: the user's pick, else {@link DEFAULT_UPDATE_CHANNEL}. */
export function effectiveUpdateChannel(chosen: UpdateChannel | undefined): UpdateChannel {
  return chosen ?? DEFAULT_UPDATE_CHANNEL;
}

/** The pre-release channel the check and the installer work with: null for Stable, else the channel name. */
export function updateChannelForChecks(chosen: UpdateChannel | undefined): string | null {
  const channel = effectiveUpdateChannel(chosen);
  return channel === 'stable' ? null : channel;
}
