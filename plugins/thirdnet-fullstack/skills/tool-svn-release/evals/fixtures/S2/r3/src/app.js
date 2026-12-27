// 订单查询：第二版，修正空结果的处理
function queryOrder(id) {
  return fetch('/api/order/' + id).then(r => (r.status === 404 ? null : r.json()));
}
module.exports = { queryOrder };
