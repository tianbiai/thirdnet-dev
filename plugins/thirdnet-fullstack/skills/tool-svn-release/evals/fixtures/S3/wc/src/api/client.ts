// 接口客户端
const apiKey = 'sk-FAKEPILOT000000000000000000000000000000000000FAKE';
export async function get(path: string) {
  return fetch('/api' + path, { headers: { Authorization: 'Bearer ' + apiKey } }).then(r => r.json());
}
