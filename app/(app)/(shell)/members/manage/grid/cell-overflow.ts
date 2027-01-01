/** Whether a cell's value is cut off, or stands for more than it shows. */
export function cut(value: HTMLElement) {
  return value.scrollWidth > value.clientWidth || !!value.dataset.more;
}
