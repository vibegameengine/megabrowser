import { BOOKMARKS_RU } from '../features/bookmarks/i18n.ts';
import { COMMAND_PALETTE_RU } from '../features/command-palette/i18n.ts';
import { DEVTOOLS_RU } from '../features/devtools/i18n.ts';
import { DOWNLOADS_RU } from '../features/downloads/i18n.ts';
import { EXTENSIONS_RU } from '../features/extensions/i18n.ts';
import { GLANCE_RU } from '../features/glance/i18n.ts';
import { GROUPS_RU } from '../features/groups/i18n.ts';
import { HISTORY_RU } from '../features/history/i18n.ts';
import { MEDIA_HUB_RU } from '../features/media-hub/i18n.ts';
import { OOBE_RU } from '../features/oobe/i18n.ts';
import { PERMISSIONS_RU } from '../features/permissions/i18n.ts';
import { SETTINGS_RU } from '../features/settings/i18n.ts';
import { SHADER_CACHE_RU } from '../features/shader-cache/i18n.ts';
import { SPLIT_VIEW_RU } from '../features/split-view/i18n.ts';
import { SHELL_RU } from '../features/shell/i18n.ts';
import { TAB_MENUS_RU } from '../features/tab-menus/i18n.ts';
import { TAB_SWITCHER_RU } from '../features/tab-switcher/i18n.ts';
import { VERTICAL_TABS_RU } from '../features/vertical-tabs/i18n.ts';
import type { TranslationKey } from './en.ts';
import type { MessageValue } from './types.ts';

export const RU: Record<TranslationKey, MessageValue> = {
  ...SHELL_RU,
  ...BOOKMARKS_RU,
  ...HISTORY_RU,
  ...TAB_MENUS_RU,
  ...TAB_SWITCHER_RU,
  ...VERTICAL_TABS_RU,
  ...COMMAND_PALETTE_RU,
  ...DEVTOOLS_RU,
  ...GROUPS_RU,
  ...MEDIA_HUB_RU,
  ...OOBE_RU,
  ...SETTINGS_RU,
  ...DOWNLOADS_RU,
  ...EXTENSIONS_RU,
  ...GLANCE_RU,
  ...PERMISSIONS_RU,
  ...SHADER_CACHE_RU,
  ...SPLIT_VIEW_RU,
};
