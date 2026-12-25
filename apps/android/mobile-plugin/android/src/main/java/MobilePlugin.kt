package com.plugin.yunyi_mobile

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.annotation.Permission
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import app.tauri.plugin.Invoke
import okhttp3.*
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import org.json.JSONArray
import java.net.Proxy
import java.security.KeyStore
import java.security.MessageDigest
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.net.ssl.SSLContext
import javax.net.ssl.X509TrustManager

@InvokeArg
class PairArgs { var pairing: String = ""; var name: String = "Android" }
@InvokeArg
class RpcArgs { var packet: String = "" }
@InvokeArg
class ConnectArgs { var restart: Boolean = false }
@InvokeArg
class LinkArgs { var url: String = "" }

private const val ALIAS = "yunyi.lan.credentials.v1"
private val JSON = "application/json; charset=utf-8".toMediaType()

// Only local numeric IPv4 addresses and exact SHA-256 certificate pins are
// accepted. Keep OkHttp's hostname verification and disable redirects/proxies.
private class PinnedTrust(private val pin: String): X509TrustManager {
    override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
    override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String) {
        throw CertificateException("Client certificates are not used")
    }
    override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String) {
        if (chain.isEmpty()) throw CertificateException("Missing certificate")
        val cert = chain[0]
        cert.checkValidity()
        val actual = MessageDigest.getInstance("SHA-256").digest(cert.encoded)
            .joinToString("") { "%02x".format(it.toInt() and 255) }
        if (!MessageDigest.isEqual(pin.toByteArray(Charsets.US_ASCII), actual.toByteArray(Charsets.US_ASCII)))
            throw CertificateException("Paired certificate changed")
    }
}
private fun privateIpv4(host: String): Boolean {
    val p=host.split(".")
    if(p.size!=4 || p.any { !it.matches(Regex("0|[1-9][0-9]{0,2}")) }) return false
    val n=p.map { it.toInt() }
    return n.all { it in 0..255 } && (n[0]==10 || (n[0]==172 && n[1] in 16..31) || (n[0]==192 && n[1]==168))
}

@TauriPlugin(permissions = [Permission(strings = ["android.permission.ACCESS_LOCAL_NETWORK"], alias = "lan")])
class MobilePlugin(private val activity: Activity): Plugin(activity) {
    private val executor=Executors.newFixedThreadPool(6)
    private val control=Executors.newFixedThreadPool(2)
    private val timer=Executors.newSingleThreadScheduledExecutor()
    private val prefs=activity.getSharedPreferences("yunyi_lan",Activity.MODE_PRIVATE)
    private val lock=Any()
    @Volatile private var credentials: JSONObject?=null
    @Volatile private var client: OkHttpClient?=null
    @Volatile private var socket: WebSocket?=null
    @Volatile private var desired=false
    @Volatile private var generation=0
    @Volatile private var cursor=-1L
    @Volatile private var epoch=""
    private var backoff=500L

    private fun key(): SecretKey {
        val store=KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(ALIAS,null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
        }.generateKey()
    }
    private fun save(value:JSONObject) {
        val cipher=Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE,key())
        val encrypted=cipher.doFinal(value.toString().toByteArray(Charsets.UTF_8))
        val encoded=Base64.encodeToString(cipher.iv+encrypted,Base64.NO_WRAP)
        if(!prefs.edit().putString("sealed",encoded).commit()) throw IllegalStateException("无法保存设备凭据")
    }
    private fun load(): JSONObject?=synchronized(lock) {
        credentials?.let { return it }
        val sealed=prefs.getString("sealed",null) ?: return null
        val data=Base64.decode(sealed,Base64.NO_WRAP)
        require(data.size>28)
        val cipher=Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE,key(),GCMParameterSpec(128,data.copyOfRange(0,12)))
        JSONObject(String(cipher.doFinal(data.copyOfRange(12,data.size)),Charsets.UTF_8)).also {
            require(privateIpv4(it.getString("host")) && it.getInt("port") in 1024..65535 &&
                it.getString("pin").matches(Regex("[0-9a-f]{64}")) && it.getString("token").matches(Regex("[A-Za-z0-9_-]{43}")))
            credentials=it;client=transport(it.getString("pin"))
        }
    }
    private fun transport(pin:String):OkHttpClient {
        val trust=PinnedTrust(pin)
        val ssl=SSLContext.getInstance("TLS").apply { init(null,arrayOf(trust),null) }
        return OkHttpClient.Builder().sslSocketFactory(ssl.socketFactory,trust).proxy(Proxy.NO_PROXY)
            .followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false)
            .connectTimeout(8,TimeUnit.SECONDS).readTimeout(240,TimeUnit.SECONDS).writeTimeout(30,TimeUnit.SECONDS)
            .pingInterval(20,TimeUnit.SECONDS).build()
    }
    private fun root(c:JSONObject)="https://${c.getString("host")}:${c.getInt("port")}"
    private fun parsePair(raw:String):JSONObject {
        require(raw.length<=2048)
        val p=JSONObject(raw)
        require(p.keys().asSequence().toSet()==setOf("version","host","port","pin","ticket"))
        require(p.getInt("version")==1 && privateIpv4(p.getString("host")) && p.getInt("port") in 1024..65535)
        require(p.getString("pin").matches(Regex("[0-9a-f]{64}")) && p.getString("ticket").matches(Regex("[A-Za-z0-9_-]{43}")))
        return p
    }
    private fun request(c:JSONObject,path:String,body:String?=null,auth:Boolean=true):Request {
        val builder=Request.Builder().url(root(c)+path)
        if(auth) builder.header("Authorization","Bearer "+c.getString("token"))
        if(body!=null) builder.post(body.toRequestBody(JSON))
        return builder.build()
    }
    private class HttpFailure(val status:Int):Exception()
    private fun get(client:OkHttpClient,req:Request):String {
        client.newCall(req).execute().use { response ->
            if(!response.isSuccessful) throw HttpFailure(response.code)
            val body=response.body ?: throw IllegalStateException()
            val source=body.source()
            if(source.request(100L*1024*1024+1)) throw IllegalStateException("回复过大")
            return source.readUtf8()
        }
    }
    private fun safeError(e:Exception):String=when(e) {
        is HttpFailure -> when(e.status) {
            401 -> "设备授权或配对码已失效，请从电脑重新配对。"
            403 -> "此操作需要在电脑端完成，或设备不在同一局域网。"
            else -> "云仪服务拒绝请求（${e.status}）。"
        }
        is javax.net.ssl.SSLException -> "电脑身份校验失败，请核对后重新配对。"
        is IllegalArgumentException -> "配对信息不合法，请扫描电脑上的云仪二维码。"
        is java.io.IOException -> "连接断开或服务暂不可用，请检查同一 Wi-Fi；若任务已提交，请查看历史确认状态。"
        else -> "无法完成移动端操作，请检查连接与设备设置。"
    }
    private fun emit(name:String,payload:String="{}") {
        val event=JSObject()
        event.put("name",name);event.put("packet",payload)
        trigger("transport",event)
    }
    private fun stopEvents()=synchronized(lock) {
        desired=false;generation++;socket?.cancel();socket=null
    }
    private fun reconnect(ref:Int) {
        synchronized(lock) {
            if(!desired || ref!=generation)return
            val delay=backoff
            backoff=(backoff*2).coerceAtMost(5000L)
            timer.schedule({ if(desired && ref==generation) connectSocket(ref) },delay,TimeUnit.MILLISECONDS)
        }
    }
    private fun connectSocket(ref:Int) {
        val c=try {load()}catch(_:Exception){null} ?: return
        val http=client ?: return
        if(!desired||ref!=generation)return
        try {
            val health=JSONObject(get(http,request(c,"/mobile/status")))
            if(health.getString("identity")!=c.getString("pin")) throw CertificateException("Identity mismatch")
            val serverEpoch=health.getString("epoch")
            if(serverEpoch!=epoch){epoch=serverEpoch;cursor=-1}
            val req=request(c,"/mobile/events?epoch="+epoch+"&after="+cursor)
            val next=http.newWebSocket(req,object:WebSocketListener(){
                override fun onOpen(webSocket:WebSocket,response:Response){
                    if(ref!=generation||!desired){webSocket.cancel();return}
                    backoff=500;emit("core-online")
                }
                override fun onMessage(webSocket:WebSocket,text:String){
                    if(ref!=generation||!desired)return
                    try {
                        val event=JSONObject(text)
                        cursor=event.getLong("seq")
                        emit("core-event",event.getJSONObject("event").toString())
                    }catch(_:Exception){}
                }
                override fun onClosed(webSocket:WebSocket,code:Int,reason:String){failed(null)}
                override fun onFailure(webSocket:WebSocket,t:Throwable,response:Response?){failed(response?.code)}
                private fun failed(status:Int?){
                    if(ref!=generation||!desired)return
                    socket=null;emit("core-offline")
                    if(status==401||status==403){desired=false;emit("mobile-auth-lost")}
                    else reconnect(ref)
                }
            })
            synchronized(lock){ if(ref==generation&&desired)socket=next else next.cancel() }
        }catch(e:Exception){
            if(ref!=generation||!desired)return
            emit("core-offline")
            if((e is HttpFailure && e.status==401) || e is javax.net.ssl.SSLException || e is CertificateException){desired=false;emit("mobile-auth-lost")}
            else reconnect(ref)
        }
    }
    @Command
    fun saved(invoke:Invoke){
        control.execute {
            try{val c=load();invoke.resolve(JSObject().apply{put("lanPermissionRequired",android.os.Build.VERSION.SDK_INT>=37);put("paired",c!=null);put("host",c?.optString("host") ?: "")})}
            catch(e:Exception){invoke.reject(safeError(e))}
        }
    }
    @Command
    fun pair(invoke:Invoke) {
        val args=invoke.parseArgs(PairArgs::class.java)
        control.execute {
            try{
                val p=parsePair(args.pairing.trim())
                require(args.name.trim().length in 1..60)
                val http=transport(p.getString("pin"))
                val payload=JSONObject().put("ticket",p.getString("ticket")).put("name",args.name.trim()).toString()
                val result=JSONObject(get(http,request(p,"/mobile/pair",payload,false)))
                require(result.getString("identity")==p.getString("pin") && result.getString("token").matches(Regex("[A-Za-z0-9_-]{43}")))
                val c=JSONObject().put("host",p.getString("host")).put("port",p.getInt("port")).put("pin",p.getString("pin"))
                    .put("token",result.getString("token")).put("device",result.getString("device_id"))
                stopEvents()
                synchronized(lock){save(c);credentials=c;client=http;cursor=-1;epoch=""}
                invoke.resolve(JSObject().apply {put("paired",true)})
            }catch(e:Exception){invoke.reject(safeError(e))}
        }
    }
    @Command
    fun connect(invoke:Invoke){
        val args=invoke.parseArgs(ConnectArgs::class.java)
        control.execute{
            try{
                val c=load() ?: throw HttpFailure(401)
                val http=client ?: throw IllegalStateException()
                get(http,request(c,"/mobile/status"))
                synchronized(lock){
                    if(args.restart||!desired||socket==null){
                        stopEvents(); desired=true
                        if(args.restart){cursor=-1;epoch=""}
                        val ref=generation
                        timer.execute {connectSocket(ref)}
                    }
                }
                invoke.resolve(JSObject())
            }catch(e:Exception){
                if((e is HttpFailure && e.status==401) || e is javax.net.ssl.SSLException){stopEvents();emit("mobile-auth-lost")}
                else if(e is java.io.IOException){synchronized(lock){if(!desired){desired=true;reconnect(generation)}}}
                invoke.reject(safeError(e))
            }
        }
    }
    @Command
    fun rpc(invoke:Invoke){
        val args=invoke.parseArgs(RpcArgs::class.java)
        val packet=try{JSONObject(args.packet)}catch(e:Exception){invoke.reject("请求格式无效");return}
        val method=packet.optString("method")
        val pool=if(method in listOf("chat.stop","agent.cancel","trust.emergency_stop","background.stop_run","task.cancel")) control else executor
        pool.execute{
            try{
                val c=load() ?: throw HttpFailure(401)
                val http=client ?: throw IllegalStateException()
                val req=request(c,"/mobile/rpc",args.packet)
                // Retry the exact same request envelope once on transient IO,
                // never synthesize a new ID or replay on authorization failure.
                val response=try{get(http,req)}catch(e:java.io.IOException){
                    if(e is javax.net.ssl.SSLException)throw e
                    get(http,req)
                }
                invoke.resolve(JSObject().apply{put("packet",response)})
            }catch(e:Exception){invoke.reject(safeError(e))}
        }
    }
    @Command
    fun disconnect(invoke:Invoke){stopEvents();invoke.resolve(JSObject())}
    @Command
    fun unpair(invoke:Invoke){
        control.execute {
            var revoked=false
            try{val c=load();val http=client;if(c!=null&&http!=null){get(http,request(c,"/mobile/logout","{}"));revoked=true}}catch(_:Exception){}
            stopEvents()
            synchronized(lock){
                prefs.edit().remove("sealed").commit()
                credentials=null;client?.connectionPool?.evictAll();client=null;cursor=-1;epoch=""
            }
            invoke.resolve(JSObject().apply{put("revoked",revoked)})
        }
    }
    @Command
    fun openLink(invoke:Invoke){
        try{
            val url=Uri.parse(invoke.parseArgs(LinkArgs::class.java).url)
            require(url.scheme=="http"||url.scheme=="https")
            require(!url.host.isNullOrBlank() && url.userInfo==null)
            activity.runOnUiThread{
                try{activity.startActivity(Intent(Intent.ACTION_VIEW,url));invoke.resolve(JSObject())}
                catch(_:Exception){invoke.reject("无法打开系统浏览器。")}
            }
        }catch(_:Exception){invoke.reject("不支持此地址。")}
    }
}
