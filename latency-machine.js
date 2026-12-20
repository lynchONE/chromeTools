// 部署页用 machine_id 作为机器卡片的 React 键，隔离环境无法直接读取。
(() => {
  if (!/^#qp-(latency-|buy=)/.test(location.hash)) return;
  document.addEventListener("qp-latency-machine", event => {
    const card = event.target;
    if (!(card instanceof HTMLButtonElement) || !card.querySelector("h4")) return;
    const fiber = Object.keys(card).find(key => key.startsWith("__reactFiber$"));
    const id = card[fiber]?.key;
    if (typeof id === "string" && /^[\w-]{1,128}$/.test(id)) card.dataset.qpMachine = id;
  }, true);
})();
