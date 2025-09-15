(function(){
  const KEY = "apiBaseUrl";
  const input = () => document.getElementById("apiBase");
  const saveBtn = () => document.getElementById("saveBtn");

  function read(keys){
    return new Promise(res=>chrome.storage.sync.get(keys,(x)=>res(x||{})));
  }
  function write(obj){
    return new Promise(res=>chrome.storage.sync.set(obj,()=>res()));
  }

  async function init(){
    const data = await read([KEY]);
    input().value = data[KEY] || "http://localhost:5050";
    saveBtn().addEventListener("click", async ()=>{
      const v = input().value.trim().replace(/\/$/, "");
      await write({[KEY]: v});
      saveBtn().textContent = "Saved";
      setTimeout(()=>saveBtn().textContent = "Save", 1200);
    });
  }

  document.addEventListener("DOMContentLoaded", init);
})();

