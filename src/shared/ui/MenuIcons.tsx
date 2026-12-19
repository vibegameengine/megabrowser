export type MenuIconName =
  | 'back'
  | 'forward'
  | 'reload'
  | 'bookmark'
  | 'bookmarkFilled'
  | 'copy'
  | 'cleanLink'
  | 'link'
  | 'image'
  | 'save'
  | 'print'
  | 'code'
  | 'inspect'
  | 'plus'
  | 'folder'
  | 'ungroup'
  | 'window'
  | 'duplicate'
  | 'pin'
  | 'mute'
  | 'unmute'
  | 'sleep'
  | 'close'
  | 'undo'
  | 'redo'
  | 'cut'
  | 'paste'
  | 'search'
  | 'private'
  | 'edit'
  | 'selectAll';

const PATHS: Record<MenuIconName, string> = {
  back: 'M10.5 3.5L5.5 8l5 4.5',
  forward: 'M5.5 3.5L10.5 8l-5 4.5',
  reload: 'M12.5 8a4.5 4.5 0 1 1-1.3-3.2M12.5 2.8v2.5H10',
  bookmark: 'M8 2.4l1.75 3.54 3.9.57-2.82 2.75.67 3.88L8 11.3l-3.5 1.84.67-3.88L2.35 6.51l3.9-.57z',
  bookmarkFilled: 'M8 2.4l1.75 3.54 3.9.57-2.82 2.75.67 3.88L8 11.3l-3.5 1.84.67-3.88L2.35 6.51l3.9-.57z',
  copy: 'M5.5 5.5h7v8h-7zM3.5 10.5v-7h7',
  cleanLink: 'M6.5 9.5l3-3M5 11a2.5 2.5 0 0 1 0-3.5l1.5-1.5a2.5 2.5 0 0 1 3.5 0M11 5a2.5 2.5 0 0 1 0 3.5L9.5 10a2.5 2.5 0 0 1-3.5 0M12.5 2.5l.6 1.2 1.2.6-1.2.6-.6 1.2-.6-1.2-1.2-.6 1.2-.6z',
  link: 'M6.5 9.5l3-3M5 11a2.5 2.5 0 0 1 0-3.5l1.5-1.5a2.5 2.5 0 0 1 3.5 0M11 5a2.5 2.5 0 0 1 0 3.5L9.5 10a2.5 2.5 0 0 1-3.5 0',
  image: 'M2.5 3.5h11v9h-11zM2.5 10.5l3-3 2.5 2.5 2-2 3.5 2.5M6 6.5h.01',
  save: 'M8 2.5v7.5M5 7.5L8 10.5l3-3M3 12.5h10',
  print: 'M4.5 5.5v-3h7v3M4.5 11h-2V6.5h11V11h-2M4.5 9.5h7v4h-7z',
  code: 'M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5M9 3.5l-2 9',
  inspect: 'M3 3h10v7.5H3zM6 13h4M8 10.5V13M5.5 6.8l1.2 1.2 2.8-2.8',
  plus: 'M8 3.2v9.6M3.2 8h9.6',
  folder: 'M2.5 4.5h4l1.5 1.5h5.5v6.5h-11z',
  ungroup: 'M2.5 4.5h4l1.5 1.5h5.5v6.5h-11zM5.5 9h5',
  window: 'M2.5 3.5h11v9h-11zM2.5 6h11',
  duplicate: 'M4.5 4.5h8v8h-8zM3 10.5V3h7.5',
  pin: 'M5.5 2.5h5l-.8 4 1.8 1.8v1.2H4.5V8.3l1.8-1.8zM8 9.5v4',
  mute: 'M3 6.2h2.6L9 3.5v9L5.6 9.8H3zM11 6l3 4M14 6l-3 4',
  unmute: 'M3 6.2h2.6L9 3.5v9L5.6 9.8H3zM11 5.5a3.2 3.2 0 0 1 0 5M12.8 4a5.2 5.2 0 0 1 0 8',
  sleep: 'M10.8 10.5A4.8 4.8 0 0 1 5.5 3.2a5 5 0 1 0 7.3 6.3 4.8 4.8 0 0 1-2 1z',
  close: 'M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6',
  undo: 'M4 6.5h5.5a3 3 0 1 1 0 6H7M6 4.2L3.5 6.5 6 8.8',
  redo: 'M12 6.5H6.5a3 3 0 1 0 0 6H9M10 4.2l2.5 2.3L10 8.8',
  cut: 'M5 5l6 6M11 5L5 11M4.5 12a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM11.5 12a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z',
  paste: 'M5.5 3h5v2h-5zM4 4h1.5M10.5 4H12v9H4V4z',
  search: 'M7.2 11.4a4.2 4.2 0 1 1 0-8.4 4.2 4.2 0 0 1 0 8.4zM13.2 13.2l-2.8-2.8',
  private: 'M2.5 8.5h11M4.5 8.5L5.5 4h5l1 4.5M5.8 11.2a1.4 1.4 0 1 0 0-2.8 1.4 1.4 0 0 0 0 2.8zM10.2 11.2a1.4 1.4 0 1 0 0-2.8 1.4 1.4 0 0 0 0 2.8z',
  edit: 'M11.2 2.8l2 2L6 12H4v-2zM9.8 4.2l2 2',
  selectAll: 'M3 3h2.5M10.5 3H13v2.5M13 10.5V13h-2.5M5.5 13H3v-2.5M5.5 6h5M5.5 8h5M5.5 10h3.5',
};

export function MenuIcon({ name }: { name: MenuIconName }) {
  const filled = name === 'bookmarkFilled';
  return (
    <svg className="menu-item-icon" viewBox="0 0 16 16" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
