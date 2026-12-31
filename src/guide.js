const url = new URL("./", location.href).href;
document.getElementById("url").textContent = url;
document.getElementById("autoUrl").textContent = `${url}#d=[Base64로 인코딩됨]&end`;
document.getElementById("copy").addEventListener("click", async event => {
  try {
    await navigator.clipboard.writeText(url);
    event.target.textContent = "복사했습니다";
  } catch {
    event.target.textContent = "주소를 길게 눌러 복사하세요";
  }
});
