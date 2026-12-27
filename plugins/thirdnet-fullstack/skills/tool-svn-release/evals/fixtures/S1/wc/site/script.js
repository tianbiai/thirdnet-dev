// 首页脚本：第二版，修正返回顶部按钮
function init() {
  console.log('home v2');
  const top = document.getElementById('top');
  if (top) top.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
}
init();
