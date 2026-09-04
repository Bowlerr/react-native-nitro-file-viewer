export function encodeMaestroUriPathComponent(value) {
  return encodeURIComponent(value).replaceAll('-', '%2D');
}
