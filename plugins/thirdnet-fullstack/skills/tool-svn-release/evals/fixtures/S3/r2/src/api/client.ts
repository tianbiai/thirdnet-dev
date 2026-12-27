// 接口客户端
export async function get(path: string) {
  return fetch('/api' + path).then(r => r.json());
}
