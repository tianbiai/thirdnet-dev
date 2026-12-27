// 订单查询：线上版本
function queryOrder(id) {
  return fetch('/api/order/' + id).then(r => r.json());
}
module.exports = { queryOrder };
