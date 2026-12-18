/** 変換の確定・取り消しは IME に任せる。WebKit は変換確定時に isComposing が先に false になる場合がある。 */
export function isImeKey(event: Pick<KeyboardEvent, 'isComposing' | 'keyCode'>): boolean {
  return event.isComposing || event.keyCode === 229;
}
