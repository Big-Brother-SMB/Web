import { io } from "https://cdn.socket.io/4.4.1/socket.io.esm.min.js";

//---------------------------cookie---------------------------
let tablecookie = document.cookie.split('; ');
let cookie = {};
for (let i in tablecookie) {
  let row = tablecookie[i].split('=')
  if (row.length == 2) {
    cookie[row[0]] = row[1];
   }
}
console.log("cookie", cookie)

function writeCookie(key, value){
  document.cookie = key + "=" + value + "; expires=Mon, 06 Oct 2100 00:00:00 GMT; path=/";
  cookie[key]=value
}

function deleteCookie(key) {
  document.cookie = key + "=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
  delete cookie[key];
}

function readCookie(key){
  return cookie[key];
}

let listKey = []
try{
  listKey=readCookie("listKey").split('/')
  listKey.pop()
}catch(Exception){}

function saveListKey(){
  let str=""
  listKey.forEach(element => {
    str+=element+"/"
  });
  writeCookie("listKey",str)
}

//---------------------------récupération du token/key---------------------------
const params = new Proxy(new URLSearchParams(window.location.search), {
  get: (searchParams, prop) => searchParams.get(prop),
});
if(params.token!=null){
  writeCookie("key",params.token)
  listKey.push(params.token)
  saveListKey()

  window.history.replaceState({}, document.title, window.location.pathname);
}

if(params.err!=null){
  document.getElementById("infos").innerHTML += params.err + "<br>"
}



//---------------------------socket---------------------------
let list_id_data=[]

try{
  listKey = listKey.filter((x, i) => listKey.indexOf(x) === i)
  for(const element of listKey){
    let socket = io({
      auth: {
        token: element
      }
    });
    list_id_data.push(await (new Promise(async function(resolve, reject) {
      socket.emit("id_data","");
      socket.once("id_data",result => {
        socket.disconnect()
        resolve(result)
      });
      setTimeout(reject,5000)
    })))
  };


  for(let i=0;i<list_id_data.length;i++){
    if(list_id_data[i]!='err')
      list_id_data[i].key=listKey[i]
  }


  let listUuid=[]
  list_id_data.forEach(e=>{
    if(e!='err'){
      listUuid.push(e.uuid)
    }else{
      listUuid.push(null)
    }
  })


  for(let i=listUuid.length-1;i>=0;i--){
    if(listUuid.indexOf(listUuid[i])!=i || listUuid[i]==null){
      listUuid.splice(i,1)
      list_id_data.splice(i,1)
      listKey.splice(i,1)
    }
  }
  saveListKey()

  console.log(listKey,list_id_data)
}catch(Exception){
  console.log(Exception)
  //window.location.reload()
}

//---------------------------bouton connection---------------------------
list_id_data.forEach(id_data=>{
  if (id_data!='err') {
    let div = document.createElement('div')
    div.classList.add('account')

    let img = document.createElement('img')
    img.classList.add("account_img")
    if(id_data.picture==null || id_data.picture==""){
      img.setAttribute("src","https://lh3.googleusercontent.com/a/default-user=s96-c")
    }else{
      img.setAttribute("src","/profile_picture/" + id_data.uuid + ".jpg")
    }
    div.appendChild(img)

    let text = document.createElement('p')
    text.classList.add('account_text')
    text.innerHTML = id_data.first_name+" "+id_data.last_name
    div.appendChild(text)

    let supp = document.createElement('img')
    supp.classList.add('account_img_supp')
    supp.setAttribute("src","/assets/index/remove.png")
    supp.addEventListener('click', () => {
      const index = list_id_data.indexOf(id_data);
      if (index > -1) {
        // Si le compte supprimé est le compte actuellement actif, on supprime le cookie "key"
        if (readCookie("key") === id_data.key) {
          deleteCookie("key");
        }
        list_id_data.splice(index, 1);
        listKey.splice(index, 1);
        saveListKey();
      }
      document.getElementById("list_accounts").removeChild(div);
    });
    div.appendChild(supp)

    div.addEventListener("click",function(event){
      if(!event.target.classList.contains("account_img_supp")){
        connect(id_data)
      }
    })
    document.getElementById("list_accounts").appendChild(div)
  }
})

document.getElementById("change").addEventListener("click",function(){
  window.location.href = window.location.origin+"/connexion/apigoogle";
})


//---------------------------connection---------------------------

async function connect(id_data){
  if(id_data!='err'){
    writeCookie("key",id_data.key)
    if(id_data.admin && id_data.admin_permission.admin_only){
      window.location.href = "/options";
    } else {
      window.location.href = "/accueil";
    }
  }
}