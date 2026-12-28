/* icons.js — SVGアイコン（絵文字は使わない） window.ICO(name, size) */
(function (global) {
  'use strict';
  // stroke系アイコン（24x24, currentColor）
  var P = {
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    back: '<path d="M14.5 5.5 8 12l6.5 6.5" stroke-width="2.6"/>',
    chev: '<path d="M9 5.5 15.5 12 9 18.5"/>',
    close: '<path d="M6 6l12 12M18 6L6 18" stroke-width="2.6"/>',
    pause: '<path d="M9 5v14M15 5v14" stroke-width="3.2"/>',
    play: '<path d="M8 5.5v13l11-6.5z" fill="currentColor" stroke="none"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3.2 2"/>',
    map: '<path d="M9 4 3.5 6v14L9 18l6 2 5.5-2V4L15 6 9 4z"/><path d="M9 4v14M15 6v14"/>',
    robot: '<rect x="5" y="9" width="14" height="10" rx="2.5"/><path d="M12 9V5.5M9 5.5h6"/><circle cx="9.2" cy="13.5" r="1.3" fill="currentColor" stroke="none"/><circle cx="14.8" cy="13.5" r="1.3" fill="currentColor" stroke="none"/><path d="M9.5 16.8h5"/>',
    people: '<circle cx="9" cy="8.5" r="3.4"/><path d="M3.5 19.5c.6-3 2.8-4.5 5.5-4.5s4.9 1.5 5.5 4.5"/><path d="M15.5 5.6a3.4 3.4 0 0 1 0 5.9M17.8 15.3c1.6.7 2.5 2 2.9 4.2"/>',
    globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.6 2.3 3.9 5.2 3.9 8.5s-1.3 6.2-3.9 8.5c-2.6-2.3-3.9-5.2-3.9-8.5S9.4 5.8 12 3.5z"/>',
    flag: '<path d="M6 21V4"/><path d="M6 5h11l-2.6 3.6L17 12H6"/>',
    cart: '<path d="M3.5 5h2.2l2.1 10.2a1.8 1.8 0 0 0 1.8 1.4h7.9a1.8 1.8 0 0 0 1.8-1.4L20.6 8H6.2"/><circle cx="10" cy="20" r="1.5" fill="currentColor" stroke="none"/><circle cx="17" cy="20" r="1.5" fill="currentColor" stroke="none"/>',
    home: '<path d="M4.5 11 12 4l7.5 7"/><path d="M6.5 9.5V20h11V9.5"/><path d="M10 20v-5h4v5"/>',
    swords: '<path d="M5 4l9.5 9.5M19 4l-9.5 9.5"/><path d="M4 15l5 5M20 15l-5 5M3.5 13.5 6 16M20.5 13.5 18 16"/>',
    sword: '<path d="M5 19 16.5 7.5M14 4l6 6-3.5.5L14 8z"/><path d="M4 15l5 5"/>',
    chart: '<path d="M4.5 4v15.5h15"/><path d="M8.5 16v-5M12.5 16V8M16.5 16v-8"/>',
    gear: '<circle cx="12" cy="12" r="3.2"/><path d="M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3M6 6l2.1 2.1M15.9 15.9 18 18M18 6l-2.1 2.1M8.1 15.9 6 18"/>',
    help: '<circle cx="12" cy="12" r="8.8"/><path d="M9.6 9.4A2.6 2.6 0 1 1 12 12.4V14"/><circle cx="12" cy="17.2" r="1.15" fill="currentColor" stroke="none"/>',
    ticket: '<path d="M3.5 7.5h17v3a2.2 2.2 0 0 0 0 4.4v2.6h-17v-2.6a2.2 2.2 0 0 0 0-4.4z"/><path d="M15.5 8.5v2.2M15.5 13.3v2.2"/>',
    gift: '<rect x="4.5" y="10" width="15" height="4"/><path d="M6.5 14v6.5h11V14M12 10v10.5"/><path d="M12 10c-3.8 0-5-1.4-5-3 0-1.4 1-2.3 2.2-2.3C11 4.7 12 7 12 10zm0 0c3.8 0 5-1.4 5-3 0-1.4-1-2.3-2.2-2.3C13 4.7 12 7 12 10z"/>',
    hammer: '<path d="M13.5 4.5c2.8-.6 5.6.7 7 3.2-1.9.3-3.2 1.2-4.2 2.8l-3.4-3.4c.9-1 .9-2 .6-2.6z"/><path d="M11.8 8.6 4.6 15.8a2 2 0 1 0 2.8 2.8l7.2-7.2"/>',
    bomb: '<circle cx="10.5" cy="14.5" r="6.5"/><path d="M14.5 9.5 17 7M17 7l1.8-2.2M18.8 4.8l.4-1.6M20.4 6.4l1.4-.6"/>',
    bolt: '<path d="M13 3 5.5 13.5H11L9.8 21 18 10h-5.6z" fill="currentColor" stroke="none"/>',
    shuffle: '<path d="M4 7h3.2c4.6 0 5.2 10 9.8 10H20M4 17h3.2c1.9 0 3.1-1.7 4.3-3.8M13.5 10.2C14.7 8.4 15.8 7 17.8 7H20"/><path d="M17.2 4.4 20 7l-2.8 2.6M17.2 14.4 20 17l-2.8 2.6"/>',
    rotate: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M19.8 3.8v4h-4"/>',
    swap: '<path d="M7 5v13M4 15l3 3.4L10 15M17 19V6M14 9l3-3.4L20 9"/>',
    shield: '<path d="M12 3.5 5 6v6c0 4.4 2.9 7.4 7 8.8 4.1-1.4 7-4.4 7-8.8V6z"/><path d="m9 11.8 2.2 2.2 4-4.2"/>',
    feather: '<path d="M19 4.5C13 5 6.5 10 5 18.5L4 20l1.7-.9C14 17.5 19 11.5 19 4.5z"/><path d="M5.5 18C8 13.5 12 9.5 17 6.5"/>',
    lock: '<rect x="6" y="11" width="12" height="9" rx="2"/><path d="M8.5 11V8a3.5 3.5 0 0 1 7 0v3"/><circle cx="12" cy="15.5" r="1.4" fill="currentColor" stroke="none"/>',
    check: '<path d="m4.5 12.5 5 5L19.5 7"/>',
    font: '<path d="M5.5 19 12 5l6.5 14M8 14.5h8"/>',
    image: '<rect x="4" y="5" width="16" height="14" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="m5 18 5-5 3 3 3-3 3 3"/>',
    frame: '<rect x="4" y="4" width="16" height="16" rx="2"/><rect x="8" y="8" width="8" height="8" rx="1"/>',
    tag: '<path d="M4 4h7.5L20 12.5a2 2 0 0 1 0 2.8l-4.7 4.7a2 2 0 0 1-2.8 0L4 11.5z"/><circle cx="8" cy="8" r="1.5" fill="currentColor" stroke="none"/>',
    effect: '<path d="M12 3.5 13.8 9 19.5 10.8 13.8 12.6 12 18 10.2 12.6 4.5 10.8 10.2 9z"/><path d="M18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z"/>',
    board: '<rect x="4" y="4" width="16" height="16" rx="2.5"/><path d="M9.3 4v16M14.7 4v16M4 9.3h16M4 14.7h16"/>',
    target: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.8"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/>',
    calendar: '<rect x="4.5" y="6" width="15" height="14" rx="2"/><path d="M4.5 10.5h15M8.5 4v4M15.5 4v4"/>',
    key: '<circle cx="8" cy="15.5" r="4.5"/><path d="m11.3 12.2 8-8M16.5 7l3 3M14 9.5l2.4 2.4"/>',
    save: '<path d="M5.5 4.5h10L19 8v11.5H5.5z"/><path d="M8.5 4.5V10h7V4.5M8.5 19.5v-6h7v6"/>',
    broom: '<path d="m15.5 3.5 5 5-8.8 8.8-5-5z"/><path d="M6.7 12.3 3.8 20.2c2.6.4 5.4-.3 7.6-2.2l-4.7-5.7z"/>',
    leaf: '<path d="M5.5 18.5C5.5 10 11 5 19.5 4.5c-.5 8.5-5.5 14-14 14z"/><path d="M5.5 18.5C8 13.5 12 9.5 17 7"/>',
    wave: '<path d="M3 9c2.5-2.6 5-2.6 7.5 0s5 2.6 7.5 0 2.2-1.8 3-1.2M3 15c2.5-2.6 5-2.6 7.5 0s5 2.6 7.5 0 2.2-1.8 3-1.2"/>',
    moon: '<path d="M19.5 15.5A8.5 8.5 0 1 1 8.5 4.5a7 7 0 0 0 11 11z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2.4M12 18.6V21M3 12h2.4M18.6 12H21M5.6 5.6l1.7 1.7M16.7 16.7l1.7 1.7M18.4 5.6l-1.7 1.7M7.3 16.7l-1.7 1.7"/>',
    snow: '<path d="M12 3.5v17M5 7l14 10M19 7 5 17M12 3.5 9.8 5.7M12 3.5l2.2 2.2M12 20.5l-2.2-2.2M12 20.5l2.2-2.2"/>',
    flower: '<circle cx="12" cy="12" r="2.4"/><path d="M12 4.5a2.6 2.6 0 0 1 0 5.2 2.6 2.6 0 0 1 0-5.2zM12 14.3a2.6 2.6 0 0 1 0 5.2 2.6 2.6 0 0 1 0-5.2zM4.5 12a2.6 2.6 0 0 1 5.2 0 2.6 2.6 0 0 1-5.2 0zM14.3 12a2.6 2.6 0 0 1 5.2 0 2.6 2.6 0 0 1-5.2 0z"/>',
    cat: '<path d="M6 5.5 5 3l4 2M18 5.5 19 3l-4 2"/><path d="M5 10a7 6.5 0 1 0 14 0 7 6.5 0 1 0-14 0z"/><circle cx="9.3" cy="11" r="1" fill="currentColor" stroke="none"/><circle cx="14.7" cy="11" r="1" fill="currentColor" stroke="none"/><path d="M11 14.2h2"/>',
    panda: '<circle cx="6" cy="6" r="2.6"/><circle cx="18" cy="6" r="2.6"/><circle cx="12" cy="13" r="7.5"/><circle cx="9.3" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="14.7" cy="12" r="1.5" fill="currentColor" stroke="none"/><path d="M11 15.8h2"/>',
    dragon: '<path d="M5 19c6 1 13-4 14-12l-4 1c1-2 1-3.5.5-5C13 5 10 8.5 9.5 12L5 10l1.8 4.5L4 16z"/><circle cx="14.5" cy="9" r="1" fill="currentColor" stroke="none"/>',
    ghost: '<path d="M6 20v-8a6 6 0 0 1 12 0v8l-2.4-2-2.3 2-2.3-2-2.4 2-2.6-2z"/><circle cx="9.5" cy="11.5" r="1.1" fill="currentColor" stroke="none"/><circle cx="14.5" cy="11.5" r="1.1" fill="currentColor" stroke="none"/>',
    skull: '<path d="M6 15.5A6.5 6.5 0 1 1 18 15.5V19H6z"/><circle cx="9.3" cy="13" r="1.7" fill="currentColor" stroke="none"/><circle cx="14.7" cy="13" r="1.7" fill="currentColor" stroke="none"/><path d="M10 19v-2.4M14 19v-2.4"/>',
    planet: '<circle cx="12" cy="12" r="5.5"/><path d="M3.5 15.5c5.5 2.8 11.5 2.8 17 0-1 3.4-5 5.5-8.5 5.5S4.5 18.9 3.5 15.5z"/>',
    candy: '<circle cx="12" cy="12" r="4.6"/><path d="M8.2 9.2 4 6.5l1 4.3-1.4 2.7 4.6-1.2M15.8 14.8 20 17.5l-1-4.3 1.4-2.7-4.6 1.2"/>',
    ice: '<path d="M7 4.5h10l-1.2 15a2 2 0 0 1-2 1.8h-3.6a2 2 0 0 1-2-1.8z"/><path d="M7.8 10h8.4"/>',
    rainbow: '<path d="M4.5 19a7.5 7.5 0 0 1 15 0"/><path d="M7.8 19a4.2 4.2 0 0 1 8.4 0"/><path d="M11 19a1 1 0 0 1 2 0"/>',
    tree: '<path d="M12 3.5 7 10h3l-4 5.5h12L14 10h3z"/><path d="M12 15.5V21"/>',
    castle: '<path d="M5.5 20.5v-13h3V5h2.6v2.5h1.8V5h2.6v2.5h3v13z"/><path d="M10.3 20.5v-4.2a1.7 1.7 0 0 1 3.4 0v4.2"/>',
    ninja: '<circle cx="12" cy="12" r="8"/><path d="M4.6 10h14.8M5.4 14.5h13.2"/><circle cx="9.4" cy="12.2" r="1" fill="currentColor" stroke="none"/><circle cx="14.6" cy="12.2" r="1" fill="currentColor" stroke="none"/>',
    wizard: '<path d="M12 3.5 6.5 14h11z"/><path d="M4 17.5c5.3-1.8 10.7-1.8 16 0M9 20.5h6"/>',
    angel: '<ellipse cx="12" cy="5.5" rx="4" ry="1.8"/><circle cx="12" cy="12.5" r="3.4"/><path d="M6 20c1.2-2.6 3.4-4 6-4s4.8 1.4 6 4"/>',
    devil: '<path d="M7 4.5c-.8 2 .2 3.8 1.8 4.7M17 4.5c.8 2-.2 3.8-1.8 4.7"/><circle cx="12" cy="13.5" r="6.5"/><circle cx="9.6" cy="13" r="1" fill="currentColor" stroke="none"/><circle cx="14.4" cy="13" r="1" fill="currentColor" stroke="none"/><path d="M9.8 16.8c1.4 1 3 1 4.4 0"/>',
    ogre: '<path d="M7 3.8 8.6 8M17 3.8 15.4 8"/><circle cx="12" cy="13.5" r="7"/><path d="M8.5 11.5h2.4M13.1 11.5h2.4M9.5 16.8c1.6 1.1 3.4 1.1 5 0"/>',
    fish: '<path d="M3.5 12c3-3.8 6.8-5.7 10.5-5.7 2.8 0 5 2.2 6.5 5.7-1.5 3.5-3.7 5.7-6.5 5.7-3.7 0-7.5-1.9-10.5-5.7z"/><circle cx="8" cy="11" r="1.1" fill="currentColor" stroke="none"/><path d="M14.5 8.5c1.2 2.2 1.2 4.8 0 7"/>',
    bubble: '<circle cx="10" cy="13" r="6"/><circle cx="17.5" cy="7.5" r="3"/><path d="M7.5 10.5a3.4 3.4 0 0 1 2-2"/>',
    gamepad: '<path d="M7.5 8h9a5 5 0 0 1 5 5.2c0 2-1.6 3.6-3.5 3.3L15.6 15H8.4L6 16.5C4.1 16.8 2.5 15.2 2.5 13.2A5 5 0 0 1 7.5 8z"/><path d="M8 11v3.4M6.3 12.7h3.4"/><circle cx="15.6" cy="11.4" r="1" fill="currentColor" stroke="none"/><circle cx="18" cy="13.8" r="1" fill="currentColor" stroke="none"/>',
    backpack: '<path d="M7 20.5v-9a5 5 0 0 1 10 0v9z"/><path d="M7 14.5h10M10 20.5v-3.4h4v3.4M10 6.5a2 2 0 0 1 4 0"/>',
    medal: '<circle cx="12" cy="14.5" r="5"/><path d="m9.5 10-2-6h3.2L12 8l1.3-4h3.2l-2 6"/><path d="m12 11.8.9 1.8 2 .3-1.4 1.4.3 2-1.8-1-1.8 1 .3-2-1.4-1.4 2-.3z" fill="currentColor" stroke="none"/>',
    palette: '<path d="M12 4a8 8 0 1 0 0 16c1.6 0 2.4-1 2.4-2.2 0-1-.8-1.6-.8-2.6 0-1.2 1-2 2.4-2H18a2.5 2.5 0 0 0 2.5-2.6C20.2 7 16.5 4 12 4z"/><circle cx="8" cy="10" r="1.2" fill="currentColor" stroke="none"/><circle cx="12" cy="7.6" r="1.2" fill="currentColor" stroke="none"/><circle cx="16" cy="10" r="1.2" fill="currentColor" stroke="none"/>',
    flashlight: '<path d="M9.5 4h5l.8 4.5H8.7z"/><path d="M10 8.5h4V20a1.5 1.5 0 0 1-1.5 1.5h-1A1.5 1.5 0 0 1 10 20z"/>',
    puzzle: '<path d="M10 4.5a2.3 2.3 0 1 1 4 0H19v5h-2.3a2.3 2.3 0 1 0 0 4H19v6H14v-2.3a2.3 2.3 0 1 0-4 0V19H5v-5h2.3a2.3 2.3 0 1 0 0-4H5v-5.5z"/>',
    hourglass: '<path d="M7 4h10M7 20h10M8 4c0 4.5 8 4.5 8 8s-8 3.5-8 8M16 4c0 4.5-8 4.5-8 8s8 3.5 8 8"/>',
    brick: '<rect x="3.5" y="6" width="17" height="12" rx="1.5"/><path d="M3.5 12h17M9 6v6M15 12v6M15 6v6M9 12v6"/>',
    drink: '<path d="M7 5h10l-1.3 14a2 2 0 0 1-2 1.8h-3.4a2 2 0 0 1-2-1.8z"/><path d="M7.6 10.5h8.8M14.5 5 16 2.8"/>',
    beach: '<path d="M12 4a8 8 0 0 1 8 8H4a8 8 0 0 1 8-8z"/><path d="M12 12v6.5a2 2 0 0 0 4 0"/>',
    city: '<path d="M5 20.5v-13h6v13M11 20.5V9h7v11.5M3.5 20.5h17"/><path d="M7.8 10.5h.01M7.8 14h.01M14.5 12.5h.01M14.5 16h.01" stroke-width="2.6"/>',
    mountain: '<path d="m3.5 19 6-10 4 6 2.6-3.6L20.5 19z"/><circle cx="17.5" cy="6" r="2"/>',
    tornado: '<path d="M4 5.5h16M6.5 9.5h11M9 13.5h7M11 17.5h4M12.3 21h1.8"/>',
    volcano: '<path d="M4 20.5 9.5 9h5L20 20.5z"/><path d="M12 9V6M9.8 6.8c.8-1.2 3.6-1.2 4.4 0"/>',
    comet: '<circle cx="16.5" cy="7.5" r="3.6"/><path d="M13.8 10.2 4.5 19.5M15.8 11.8l-6.5 8M12.2 9.2l-8.2 5.5"/>',
    aurora: '<path d="M4 18c3.5-6 6-9.5 8-13 .8 3.6 2.4 6.4 5 8.6 1.2 1 2.4 1.6 3.5 1.9"/><path d="M4 21c4-1.6 12-1.6 16 0"/>',
  };
  // fill系アイコン（色はCSS変数/指定色）
  var F = {
    /* v46: コイン — 極太黒枠 #0b0811・ゴールド地 #ffc400・三日月イエロー光沢 #fff06a・内側臙脂リング #7c101a・ドクロ顔・白楕円ハイライト */
    coin: '<circle cx="12" cy="12" r="10.9" fill="#ffc400" stroke="#0b0811" stroke-width="1.7"/><path d="M3.5 11.9C3.6 7.7 6.3 4.7 10.2 3.9 8.1 5.5 6.7 7.6 6.3 10.1c-.8.9-1.7 1.5-2.8 1.8z" fill="#fff06a"/><path d="M20.5 12.1C20.4 16.3 17.7 19.3 13.8 20.1c2.1-1.6 3.5-3.7 3.9-6.2.8-.9 1.7-1.5 2.8-1.8z" fill="#fff06a"/><path d="M12 5.7a6.4 6.4 0 0 0-6.4 6.4c0 1.9.8 3.5 2.2 4.6v1.2c0 1 .8 1.8 1.8 1.8h4.8c1 0 1.8-.8 1.8-1.8v-1.2c1.4-1.1 2.2-2.7 2.2-4.6A6.4 6.4 0 0 0 12 5.7z" fill="#f9b62a" stroke="#7c101a" stroke-width="2.1" stroke-linejoin="round"/><circle cx="9.5" cy="12.3" r="1.6" fill="#7c101a"/><circle cx="14.5" cy="12.3" r="1.6" fill="#7c101a"/><path d="M12 14.2 13.25 16.25h-2.5z" fill="#7c101a"/><ellipse cx="9.5" cy="9.3" rx="1.9" ry="1.15" transform="rotate(-35 9.5 9.3)" fill="#ffffff"/>',
    /* v46: トロフィー — 極太プラム枠 #260516・左右オレンジ丸取っ手 #f07814・金カップ #ffc000・台形台座・白楕円ハイライト */
    trophy: '<path d="M7.5 6.8H5.3a2.9 2.9 0 0 0-2.9 2.9v.2a3.7 3.7 0 0 0 3.7 3.7h1.4" fill="none" stroke="#260516" stroke-width="4.6" stroke-linecap="round"/><path d="M16.5 6.8h2.2a2.9 2.9 0 0 1 2.9 2.9v.2a3.7 3.7 0 0 1-3.7 3.7h-1.4" fill="none" stroke="#260516" stroke-width="4.6" stroke-linecap="round"/><path d="M7.5 6.8H5.3a2.9 2.9 0 0 0-2.9 2.9v.2a3.7 3.7 0 0 0 3.7 3.7h1.4" fill="none" stroke="#f07814" stroke-width="2.3" stroke-linecap="round"/><path d="M16.5 6.8h2.2a2.9 2.9 0 0 1 2.9 2.9v.2a3.7 3.7 0 0 1-3.7 3.7h-1.4" fill="none" stroke="#f07814" stroke-width="2.3" stroke-linecap="round"/><path d="M9.3 15.1h5.4l1.6 3.8H7.7z" fill="#f07814" stroke="#260516" stroke-width="1.9" stroke-linejoin="round"/><path d="M7.4 18.6h9.2c.5 0 .9.4.9.9l.5 1.5c.2.6-.3 1.2-.9 1.2H6.9c-.6 0-1.1-.6-.9-1.2l.5-1.5c.2-.5.4-.9.9-.9z" fill="#ffc000" stroke="#260516" stroke-width="1.9" stroke-linejoin="round"/><path d="M5.6 8.1h12.8v2.2a6.4 6.4 0 0 1-6.4 6.4 6.4 6.4 0 0 1-6.4-6.4z" fill="#ffc000" stroke="#260516" stroke-width="1.9" stroke-linejoin="round"/><path d="M15.7 8.5h2.6v1.9a6.1 6.1 0 0 1-2.6 4.9z" fill="#f07814"/><ellipse cx="9.4" cy="13.8" rx="1.6" ry="1.0" transform="rotate(-38 9.4 13.8)" fill="#ffffff"/><rect x="4.7" y="3.3" width="14.6" height="5.2" rx="1.3" fill="#ffc000" stroke="#260516" stroke-width="1.9"/><path d="M16.4 3.8h1.7c.55 0 .85.4.85 1v3.4c0 .6-.3.9-.85.9h-1.7z" fill="#f07814"/>',
    power: '<path d="M12 2.6 14.6 8.4 21 9.2l-4.6 4.3 1.2 6.2L12 16.8 6.4 19.7l1.2-6.2L3 9.2l6.4-.8z" fill="#ff7ad9" stroke="#b03aa0" stroke-width="1"/><path d="M12 6.2 13.4 9.4 16.8 9.8 14.3 12.1 15 15.5 12 13.8z" fill="#ffd0f4"/>',
    hyper: '<path d="M12.4 2.6c.5 3.4-1 5.2-2.6 7-1.2 1.4-2.2 2.8-2.2 4.8a4.8 4.8 0 0 0 9.6 0c0-1.8-.8-3.2-2-4.6-.4 1.1-1.1 1.8-2 2.3.4-3.6 0-6.8-1.2-9.5z" fill="#a34bff"/><path d="M12 21.6a3.2 3.2 0 0 1-3.2-3.2c0-1.5 1-2.6 2-3.6.7-.8 1.2-1.7 1.2-3 1.7 1.3 3.2 3.4 3.2 5.5a3.2 3.2 0 0 1-3.2 4.3z" fill="#ff8af0"/><path d="M12 19.6a1.6 1.6 0 0 1-1.6-1.6c0-1 .8-1.5 1.2-2.3.8.8 2 1.6 2 2.6a1.6 1.6 0 0 1-1.6 1.3z" fill="#fff"/>',
    gear_d: '<path d="M12 2.4 21.6 12 12 21.6 2.4 12z" fill="#1d2b53" stroke="#7b9bff" stroke-width="1.2"/><circle cx="12" cy="12" r="3.1" fill="none" stroke="#e6f0ff" stroke-width="1.7"/><path d="M12 6.6v2.3M12 15.1v2.3M6.6 12h2.3M15.1 12h2.3M8.2 8.2l1.6 1.6M14.2 14.2l1.6 1.6M15.8 8.2l-1.6 1.6M9.8 14.2l-1.6 1.6" stroke="#e6f0ff" stroke-width="1.4" stroke-linecap="round"/>',
    gadget_s: '<path d="M12 2.6 20.4 7.2v9.6L12 21.4 3.6 16.8V7.2z" fill="#2e9a3f" stroke="#1a6b2a" stroke-width="1.1"/><path d="M12 5 17.8 8.2v7.2L12 18.6 6.2 15.4V8.2z" fill="#57d96a"/><circle cx="12" cy="12" r="3.4" fill="none" stroke="#0e5a1c" stroke-width="1.8"/><path d="M12 7.4v2M12 14.6v2M7.4 12h2M14.6 12h2" stroke="#0e5a1c" stroke-width="1.6" stroke-linecap="round"/>',
    star_s: '<path d="M12 1.9 14.9 7.6 21.4 8.5l-4.7 4.3 1.2 6.3L12 16.1 6.1 19.1l1.2-6.3L2.6 8.5l6.5-.9z" fill="#ffb21f" stroke="#b9700a" stroke-width="1.1" stroke-linejoin="round"/><path d="M12 4.6 14 8.7l4.4.6-3.2 3 .8 4.3L12 14.4 8 16.6l.8-4.3-3.2-3 4.4-.6z" fill="#ffe066"/><circle cx="12" cy="11.4" r="2.4" fill="#ff7a1f"/>',
    /* v46: エメラルド — 極太ワイン黒枠 #2d0611・6面ベベル（左上 #faff9c / 右上＆左 #32c932 / 下＆右下 #0d9e8a / 最右下 #0c6c82）・中央ライム六芒星 #cbff18・白スパークル */
    gem: '<circle cx="12" cy="12" r="10.2" fill="#0d9e8a"/><path d="M12 12 12 1.8 A10.2 10.2 0 0 1 20.83 6.9 Z" fill="#32c932"/><path d="M12 12 20.83 6.9 A10.2 10.2 0 0 1 20.83 17.1 Z" fill="#149c86"/><path d="M12 12 20.83 17.1 A10.2 10.2 0 0 1 12 22.2 Z" fill="#0c6c82"/><path d="M12 12 12 22.2 A10.2 10.2 0 0 1 3.17 17.1 Z" fill="#0d9e8a"/><path d="M12 12 3.17 17.1 A10.2 10.2 0 0 1 3.17 6.9 Z" fill="#32c932"/><path d="M12 12 3.17 6.9 A10.2 10.2 0 0 1 12 1.8 Z" fill="#faff9c"/><polygon points="12,4.4 14.45,7.76 18.58,8.2 16.9,12 18.58,15.8 14.45,16.24 12,19.6 9.55,16.24 5.42,15.8 7.1,12 5.42,8.2 9.55,7.76" fill="#cbff18"/><path d="M9.3 6.5c.6 0 .95.45.95 1.05v.85h.85c.6 0 1.05.35 1.05.95s-.45.95-1.05.95h-.85v.85c0 .6-.35 1.05-.95 1.05s-.95-.45-.95-1.05v-.85h-.85c-.6 0-1.05-.35-1.05-.95s.45-.95 1.05-.95h.85V7.55c0-.6.35-1.05.95-1.05z" fill="#ffffff"/><circle cx="12" cy="12" r="10.2" fill="none" stroke="#2d0611" stroke-width="1.7"/>',
    crown: '<path d="M4 17.5 3.2 8.5l5.3 3.6L12 6l3.5 6.1 5.3-3.6L20 17.5z" fill="#ffcf3f" stroke="#d99a16" stroke-width="1.2" stroke-linejoin="round"/><path d="M4.5 20h15" stroke="#d99a16" stroke-width="2.4" stroke-linecap="round"/>',
    flame: '<path d="M12.6 3.2c.4 3.2-.8 4.8-2.2 6.4-1.2 1.4-2.2 2.7-2.2 4.6a4.6 4.6 0 0 0 9.2 0c0-1.7-.8-3-1.8-4.3-.4 1-1 1.7-1.9 2.2.3-3.4-.1-6.4-1.1-8.9z" fill="#ff8a2a"/><path d="M12 21a3 3 0 0 1-3-3c0-1.4.9-2.4 1.8-3.4.7-.8 1.2-1.6 1.2-2.8 1.6 1.2 3 3.2 3 5.2a3 3 0 0 1-3 3z" fill="#ffc93f"/>',
    heart: '<path d="M12 20.3C6.4 16.6 3.8 13.4 3.8 9.9A4.6 4.6 0 0 1 12 7a4.6 4.6 0 0 1 8.2 2.9c0 3.5-2.6 6.7-8.2 10.4z" fill="currentColor"/>',
    star: '<path d="m12 3.8 2.5 5.2 5.7.8-4.1 4 1 5.6-5.1-2.7-5.1 2.7 1-5.6-4.1-4 5.7-.8z" fill="currentColor"/>',
    sparkle: '<path d="M11 3.5 12.6 9 18 10.6 12.6 12.2 11 17.6 9.4 12.2 4 10.6 9.4 9z" fill="currentColor"/><path d="M18 14.5l.9 2.6 2.6.9-2.6.9-.9 2.6-.9-2.6-2.6-.9 2.6-.9z" fill="currentColor"/>',
    dice: '<rect x="4" y="4" width="16" height="16" rx="3.6" fill="currentColor"/><circle cx="8.6" cy="8.6" r="1.7" fill="#223"/><circle cx="15.4" cy="8.6" r="1.7" fill="#223"/><circle cx="8.6" cy="15.4" r="1.7" fill="#223"/><circle cx="15.4" cy="15.4" r="1.7" fill="#223"/>',
    /* --- ブロック／ジュエル系（スキン・アイコン用のリッチSVG） --- */
    cube_classic: '<path d="M12 2.2 21.4 7v10L12 21.8 2.6 17V7z" fill="#0f5aa8"/><path d="M12 2.2 21.4 7 12 11.8 2.6 7z" fill="#9adcff"/><path d="M2.6 7 12 11.8v10L2.6 17z" fill="#39a6f5"/><path d="M21.4 7 12 11.8v10l9.4-4.8z" fill="#0c4f9c"/><path d="M12 2.2 21.4 7 12 11.8 2.6 7z" fill="none" stroke="#eaf9ff" stroke-width=".8" opacity=".9"/><path d="M3.4 7.7 11.4 12v8.6" stroke="#bfe9ff" stroke-width=".8" opacity=".45" fill="none"/><path d="M20.6 7.7 12.6 12v8.6" stroke="#042e63" stroke-width=".9" opacity=".5" fill="none"/><path d="M4.6 8.6v6.2l5.4 2.8v-6.2z" fill="#fff" opacity=".22"/><circle cx="8.6" cy="6.5" r=".85" fill="#fff" opacity=".95"/>',
    cube_gem: '<path d="M12 2.2 21.4 7v10L12 21.8 2.6 17V7z" fill="#0d2f78"/><path d="M12 2.2 21.4 7 12 11.8 2.6 7z" fill="#b8f9ff"/><path d="M2.6 7 12 11.8v10L2.6 17z" fill="#2fc4ff"/><path d="M21.4 7 12 11.8v10l9.4-4.8z" fill="#1550c8"/><path d="M12 11.8 21.4 7 12 2.2 2.6 7z" fill="none" stroke="#e9ffff" stroke-width=".7" opacity=".85"/><path d="M12 11.8 18.4 8.3v6.4L12 18.2 5.6 14.7V8.3z" fill="none" stroke="#d2fbff" stroke-width=".7" opacity=".65"/><path d="M12 11.8 18.4 8.3v6.4L12 18.2z" fill="#fff" opacity=".16"/><path d="M5 8.9 9.4 6.3 12 11.8 7.2 14.1z" fill="#fff" opacity=".22"/><path d="M8.3 5.6 9.7 9.3 12 7.5z" fill="#fff" opacity=".85"/>',
    cube_crystal: '<path d="M12 2.2 21.4 7v10L12 21.8 2.6 17V7z" fill="#5fd2ee" opacity=".55"/><path d="M12 2.2 21.4 7 12 11.8 2.6 7z" fill="#f2ffff"/><path d="M2.6 7 12 11.8v10L2.6 17z" fill="#c4f7ff"/><path d="M21.4 7 12 11.8v10l9.4-4.8z" fill="#6fd8f5"/><path d="M12 2.2 21.4 7 12 11.8 2.6 7 12 2.2z" fill="none" stroke="#fff" stroke-width="1" opacity=".95"/><path d="M2.6 7 12 11.8l9.4-4.8M12 11.8v10" fill="none" stroke="#fff" stroke-width=".9" opacity=".75"/><path d="M9.6 6.1 12 11.8 5.4 14.6z" fill="#fff" opacity=".55"/><path d="M12.6 13.4 18.6 9.6v5.8L12.6 18z" fill="#fff" opacity=".3"/><path d="M17.2 4.2 17.7 5.7 19.2 6.2 17.7 6.7 17.2 8.2 16.7 6.7 15.2 6.2 16.7 5.7z" fill="#fff" opacity=".95"/><path d="M6.6 15.8 7 16.9 8.1 17.3 7 17.7 6.6 18.8 6.2 17.7 5.1 17.3 6.2 16.9z" fill="#fff" opacity=".8"/>',
    cube_gold: '<path d="M12 2.2 21.4 7v10L12 21.8 2.6 17V7z" fill="#8f5c05"/><path d="M12 2.2 21.4 7 12 11.8 2.6 7z" fill="#fff6b8"/><path d="M2.6 7 12 11.8v10L2.6 17z" fill="#ffcb3a"/><path d="M21.4 7 12 11.8v10l9.4-4.8z" fill="#c98708"/><path d="M12 2.2 21.4 7 12 11.8 2.6 7z" fill="none" stroke="#fffbe0" stroke-width=".9" opacity=".95"/><path d="M4 8.2 9.6 11.3 12 18.4 8.4 16.7z" fill="#fff" opacity=".4"/><path d="M19.8 8.3 13.4 11.6v5.2l6.4-3.2z" fill="#7a4a02" opacity=".35"/><path d="M15.6 5.3 16 6.5 17.2 6.9 16 7.3 15.6 8.5 15.2 7.3 14 6.9 15.2 6.5z" fill="#fff"/>',
    cube_crown: '<path d="M6.8 8.8 6.4 5.2l3 2 2.6-2.6 2.6 2.6 3-2-.4 3.6z" fill="#ffcf3f" stroke="#c98a12" stroke-width=".7" stroke-linejoin="round"/><path d="M7.4 8.2h9.2" stroke="#fff6b8" stroke-width=".8" opacity=".9"/><path d="M12 7.2 19.6 11v8L12 22.6 4.4 19v-8z" fill="#0f5aa8"/><path d="M12 7.2 19.6 11 12 14.8 4.4 11z" fill="#9adcff"/><path d="M4.4 11 12 14.8v7.8L4.4 19z" fill="#39a6f5"/><path d="M19.6 11 12 14.8v7.8l7.6-3.7z" fill="#0c4f9c"/><path d="M12 7.2 19.6 11 12 14.8 4.4 11z" fill="none" stroke="#eaf9ff" stroke-width=".7" opacity=".85"/><circle cx="8.8" cy="10.2" r=".8" fill="#fff" opacity=".9"/>',
    /* --- 追加アイコン（ショップ用・絵文字なしのリッチSVG） --- */
    cube_plasma: '<path d="M12 2.2 21.4 7v10L12 21.8 2.6 17V7z" fill="#120a3a"/><path d="M12 2.2 21.4 7 12 11.8 2.6 7z" fill="#8ef6ff"/><path d="M2.6 7 12 11.8v10L2.6 17z" fill="#3f5cff"/><path d="M21.4 7 12 11.8v10l9.4-4.8z" fill="#2a1d8f"/><path d="M12 2.2 21.4 7 12 11.8 2.6 7z" fill="none" stroke="#e6ffff" stroke-width=".8" opacity=".9"/><path d="M4.6 8.6v6.2l5.4 2.8v-6.2z" fill="#fff" opacity=".16"/><path d="m13.8 6.2-3.2 4.4h2.3l-1.1 3.7 4.4-5.4h-2.6z" fill="#fff" stroke="#8ef6ff" stroke-width=".4" stroke-linejoin="round"/><path d="M6.2 13.2l1.8 2.2M17.8 15.6l-1.4 1.7" stroke="#8ef6ff" stroke-width="1" stroke-linecap="round" opacity=".85"/>',
    cube_neon: '<path d="M12 2.2 21.4 7v10L12 21.8 2.6 17V7z" fill="#050d1c"/><path d="M12 2.2 21.4 7 12 11.8 2.6 7z" fill="#0d3050"/><path d="M2.6 7 12 11.8v10L2.6 17z" fill="#08192e"/><path d="M21.4 7 12 11.8v10l9.4-4.8z" fill="#040c18"/><path d="M12 2.2 21.4 7 12 11.8 2.6 7 12 2.2z" fill="none" stroke="#22e8ff" stroke-width="1.1" stroke-linejoin="round"/><path d="M2.6 7 12 11.8v10" fill="none" stroke="#ff2bd6" stroke-width="1.1" stroke-linejoin="round"/><path d="M21.4 7 12 11.8M2.6 17l9.4-5.2" fill="none" stroke="#22e8ff" stroke-width=".9" opacity=".8"/><circle cx="12" cy="11.8" r="1.5" fill="#fff" opacity=".95"/><path d="M5.2 10.4v3.4M18.8 10.4v3.4" stroke="#ff2bd6" stroke-width=".9" opacity=".8"/>',
    gem_sapphire: '<path d="M12 2.4 20.8 7v10L12 21.6 3.2 17V7z" fill="#0a2b8f"/><path d="M12 4.4c4.6 0 7.4 2.6 7.4 7.6s-2.8 7.6-7.4 7.6-7.4-2.6-7.4-7.6S7.4 4.4 12 4.4z" fill="#3f7bff"/><path d="M12 4.4c2.4 0 4.2 1.4 5.2 3.6-1.4-.7-3.2-1-5.2-1s-3.8.3-5.2 1c1-2.2 2.8-3.6 5.2-3.6z" fill="#b8d4ff"/><path d="M5.4 12.2c.6 3.4 3 5.4 6.6 5.4s6-2 6.6-5.4c-.9 2-3.3 3.2-6.6 3.2s-5.7-1.2-6.6-3.2z" fill="#123fb0" opacity=".7"/><path d="M12 2.4 20.8 7 12 11.4 3.2 7z" fill="none" stroke="#cfe4ff" stroke-width=".7" opacity=".8"/><path d="M8.2 6.6 10 10.2 12 11.4" stroke="#fff" stroke-width=".8" fill="none" opacity=".75"/>',
    block_bomb: '<rect x="3.6" y="6.2" width="14.6" height="14.6" rx="2.4" fill="#1f2937"/><rect x="5.4" y="8" width="11" height="11" rx="1.6" fill="#374151"/><path d="M18.2 9.2c1.8-.6 3-2 2.6-3.8M20.4 4.4l1.6-1.6" stroke="#f59e0b" stroke-width="1.4" stroke-linecap="round"/><path d="M20.2 4.6l.8 1.6 1.6.4-1.2 1.2.2 1.6" fill="none" stroke="#fbbf24" stroke-width=".9"/><path d="M7.6 10.2h6.6v1.8H7.6zM7.6 14h4.4v1.8H7.6z" fill="#9ca3af" opacity=".55"/><path d="M9.8 12.6h2.2v1.2H9.8z" fill="#ef4444"/>',
    crown_royal: '<path d="M3.4 18.2 2.6 7.4l5.6 3.8L12 4.6l3.8 6.6 5.6-3.8-.8 10.8z" fill="#ffd25a" stroke="#b8860b" stroke-width="1" stroke-linejoin="round"/><path d="M4.4 11.6 5 9.4l3.4 2.4z" fill="#fff3b0" opacity=".8"/><path d="M12 6.6 9.8 10.4h4.4z" fill="#fffbe0" opacity=".9"/><circle cx="12" cy="14.6" r="1.5" fill="#e53935"/><circle cx="7.4" cy="14.2" r="1.1" fill="#29b6f6"/><circle cx="16.6" cy="14.2" r="1.1" fill="#29b6f6"/><path d="M4 20.4h16" stroke="#b8860b" stroke-width="2.2" stroke-linecap="round"/><path d="M6.2 12.4v2.6M17.8 12.4v2.6" stroke="#b8860b" stroke-width=".8" opacity=".6"/>',
    sword_energy: '<path d="M14.6 3.2 20.8 3l-.2 6.2-8.2 8.2-5.8-5.8z" fill="#7cf7ff"/><path d="M14.6 3.2 20.8 3l-.2 6.2-4.2-1.8-1.8-4.2z" fill="#ffffff"/><path d="M14.6 3.2 20.8 3l-.2 6.2-4.2-1.8-1.8-4.2z" fill="#fff" opacity=".5"/><path d="M6.2 12.6 11.8 18.2" stroke="#0ea5e9" stroke-width="2.4"/><path d="M3.4 15.4 8.6 20.6M2.6 18.4l3-3" stroke="#94a3b8" stroke-width="2" stroke-linecap="round"/><path d="M15 6.4 18.4 8.2" stroke="#fff" stroke-width=".9" opacity=".8"/>',
    star_nova: '<path d="M12 2.4l1.4 5.6 5-3-3 5 5.8 1.2-5.4 2.2 3.4 4.8-5.6-1.4-.4 5.8-2.6-5.2-4.4 3.8 1.8-5.6L2.4 12l5.6-1.6-2.4-5.2 4.8 3z" fill="#ffd83d"/><path d="M12 6.2l.9 3.4 3-1.8-1.8 3 3.5.7-3.3 1.3 2 2.9-3.4-.9-.2 3.5-1.6-3.1-2.6 2.3 1-3.4-3.4-.6 3.4-1-1.4-3.1 2.9 1.8z" fill="#fff9c4"/><circle cx="12" cy="12" r="1.6" fill="#fff"/><path d="M12 2.4v2.2M12 19.4v2.2M2.4 12h2.2M19.4 12h2.2" stroke="#ffe98a" stroke-width=".9" opacity=".9"/>',
    orb_energy: '<circle cx="12" cy="12" r="7.4" fill="#1b1145"/><circle cx="12" cy="12" r="6.2" fill="#5b3fd0"/><ellipse cx="12" cy="12" rx="6" ry="2.6" fill="none" stroke="#c9a2ff" stroke-width="1" opacity=".9" transform="rotate(-28 12 12)"/><ellipse cx="12" cy="12" rx="6" ry="2.6" fill="none" stroke="#8ef6ff" stroke-width=".8" opacity=".8" transform="rotate(38 12 12)"/><circle cx="10" cy="9.6" r="2.4" fill="#e6d9ff" opacity=".7"/><circle cx="12" cy="12" r="1.6" fill="#fff"/><circle cx="18.6" cy="6.6" r=".8" fill="#fff"/><circle cx="5.4" cy="17.4" r=".7" fill="#fff" opacity=".9"/>',
    planet_ring: '<circle cx="12" cy="12" r="5.6" fill="#2f4cc8"/><path d="M9.4 9.2a3 3 0 0 1 2.6-1.2 2.2 2.2 0 0 1 0 4.4 3 3 0 0 0-2.6 1.2 2.2 2.2 0 0 0 4.4 0" fill="none" stroke="#8ef6ff" stroke-width="1" opacity=".8"/><ellipse cx="12" cy="12" rx="10.4" ry="3.4" fill="none" stroke="#ffd83d" stroke-width="1.3" opacity=".85" transform="rotate(-22 12 12)"/><ellipse cx="12" cy="12" rx="10.4" ry="3.4" fill="none" stroke="#fff3b0" stroke-width=".5" opacity=".8" transform="rotate(-22 12 12)"/><circle cx="8.6" cy="8.8" r="1.2" fill="#b8d4ff" opacity=".7"/>',
  };
  /* 旧名 cube は新しいクラシックキューブに揃える */
  F.cube = F.cube_classic;
  // HUD再描画などで同じアイコンを何度も組み立てるため、結果をキャッシュする。
  // アイコン名は data.js の icon フィールド等から動的に引かれる。
  // 未参照アイコンは削除済み。未知の名前は cube にフォールバックする。
  var icoCache = {};
  var icoCacheCount = 0;
  function ico(name, size) {
    size = size || 22;
    var key = name + '|' + size;
    var cached = icoCache[key];
    if (cached) return cached;
    var body = F[name] || P[name] || F.cube;
    var filled = !!F[name];
    var svg = '<svg class="ico-svg" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" aria-hidden="true"' +
      (filled ? '' : ' fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"') +
      '>' + body + '</svg>';
    if (icoCacheCount >= 512) { icoCache = {}; icoCacheCount = 0; }
    icoCache[key] = svg;
    icoCacheCount++;
    return svg;
  }
  global.ICO = ico;
  global.ICO_NAMES = Object.keys(P).concat(Object.keys(F));
})(window);
