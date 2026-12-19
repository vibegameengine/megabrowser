import { BOOKMARKS_EN } from '../features/bookmarks/i18n.ts';
import { COMMAND_PALETTE_EN } from '../features/command-palette/i18n.ts';
import { DEVTOOLS_EN } from '../features/devtools/i18n.ts';
import { DOWNLOADS_EN } from '../features/downloads/i18n.ts';
import { EXTENSIONS_EN } from '../features/extensions/i18n.ts';
import { GLANCE_EN } from '../features/glance/i18n.ts';
import { GROUPS_EN } from '../features/groups/i18n.ts';
import { HISTORY_EN } from '../features/history/i18n.ts';
import { MEDIA_HUB_EN } from '../features/media-hub/i18n.ts';
import { OOBE_EN } from '../features/oobe/i18n.ts';
import { PERMISSIONS_EN } from '../features/permissions/i18n.ts';
import { SETTINGS_EN } from '../features/settings/i18n.ts';
import { SHADER_CACHE_EN } from '../features/shader-cache/i18n.ts';
import { SPLIT_VIEW_EN } from '../features/split-view/i18n.ts';
import { SHELL_EN } from '../features/shell/i18n.ts';
import { TAB_MENUS_EN } from '../features/tab-menus/i18n.ts';
import { TAB_SWITCHER_EN } from '../features/tab-switcher/i18n.ts';
import { VERTICAL_TABS_EN } from '../features/vertical-tabs/i18n.ts';
import type { MessageValue } from './types.ts';

export const EN = {
  ...SHELL_EN,
  ...BOOKMARKS_EN,
  ...HISTORY_EN,
  ...TAB_MENUS_EN,
  ...TAB_SWITCHER_EN,
  ...VERTICAL_TABS_EN,
  ...COMMAND_PALETTE_EN,
  ...DEVTOOLS_EN,
  ...GROUPS_EN,
  ...MEDIA_HUB_EN,
  ...OOBE_EN,
  ...SETTINGS_EN,
  ...DOWNLOADS_EN,
  ...EXTENSIONS_EN,
  ...GLANCE_EN,
  ...PERMISSIONS_EN,
  ...SHADER_CACHE_EN,
  ...SPLIT_VIEW_EN,
} as const satisfies Record<string, MessageValue>;

export type TranslationKey = keyof typeof EN;
