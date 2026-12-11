const imageSearchEngines = Object.freeze({
  bing: { name: "必应", url: "https://www.bing.com/images", hosts: ["www.bing.com", "cn.bing.com"], path: "/images", input: "#sb_fileinput", button: "#sb_sbi" },
  google: { name: "Google Lens", url: "https://lens.google.com/v3/upload", hosts: ["lens.google.com"] },
  yandex: { name: "Yandex", url: "https://yandex.com/images/", hosts: ["yandex.com", "yandex.ru"] },
  saucenao: { name: "SauceNAO · 插画来源", url: "https://saucenao.com/search.php", hosts: ["saucenao.com"] }
});
