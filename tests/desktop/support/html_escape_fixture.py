"""Offline synthetic browser fixture for a native HTML leaf."""
import re

# A real WebGL draw (when available), a user-triggered oscillator, and a
# hostile fetch probe. No real URL is fetched: the test asserts CSP denies it.
HTML = """<!doctype html><html lang="zh"><head><meta charset="utf-8">
<style>body{background:red}button{background:var(--action-fill);color:var(--on-accent)}button#stop{background:var(--field-surface);color:var(--ink)}main{max-width:100%}canvas{width:100%;height:160px;display:block;background:transparent;border-radius:var(--radius-1)}label{display:block}</style></head>
<body><main class="yy-stack"><h3 class="yy-heading">旋转空间与声音</h3><canvas id="scene" width="640" height="160"></canvas>
<label>旋转角度<input id="angle" type="range" min="0" max="360" value="0"></label>
<p id="status" class="yy-caption"></p><div class="yy-row"><button id="play" class="yy-primary">播放测试音</button><button id="stop">停止测试音</button>
<span id="audio">未播放</span></div><span id="blocked" class="yy-caption"></span></main>
<script>
const gl=scene.getContext('webgl'); let angleValue=0;
if(gl){
 const v=gl.createShader(gl.VERTEX_SHADER); gl.shaderSource(v,'attribute vec2 a;uniform float angle;void main(){float c=cos(angle),s=sin(angle);gl_Position=vec4(mat2(c,-s,s,c)*a,0.0,1.0);}');gl.compileShader(v);
 const f=gl.createShader(gl.FRAGMENT_SHADER);gl.shaderSource(f,'precision mediump float;uniform vec4 tint;void main(){gl_FragColor=tint;}');gl.compileShader(f);
 const p=gl.createProgram();gl.attachShader(p,v);gl.attachShader(p,f);gl.linkProgram(p);gl.useProgram(p);
 const b=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([0,.65,-.6,-.55,.6,-.55]),gl.STATIC_DRAW);
 const a=gl.getAttribLocation(p,'a');gl.enableVertexAttribArray(a);gl.vertexAttribPointer(a,2,gl.FLOAT,false,0,0);
 const u=gl.getUniformLocation(p,'angle');
 const tint=gl.getUniformLocation(p,'tint');const draw=()=>{const rgb=window.yunyiDesign.color('--data-primary').match(/\\d+/g).slice(0,3).map(n=>Number(n)/255);gl.uniform4f(tint,...rgb,1);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);gl.uniform1f(u,angleValue*Math.PI/180);gl.drawArrays(gl.TRIANGLES,0,3);status.textContent='WebGL '+angleValue+' 度';};
 const status=document.getElementById('status');draw();window.addEventListener('yunyi:theme',draw);angle.oninput=()=>{angleValue=Number(angle.value);draw();};
}else{
 // 真实 CPU 三维投影：8 个立方体顶点绕 Y 轴旋转，透视投影到 Canvas。
 const c=scene.getContext('2d'), vertices=[[-1,-1,-1],[1,-1,-1],[1,1,-1],[-1,1,-1],[-1,-1,1],[1,-1,1],[1,1,1],[-1,1,1]];
 const edges=[[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]];
 function drawCpu(){
   if(!c){document.getElementById('status').textContent='当前无法绘制';return;}
   const a=angleValue*Math.PI/180,co=Math.cos(a),si=Math.sin(a);
   const pts=vertices.map(([x,y,z])=>{const X=x*co-z*si,Z=x*si+z*co;const f=115/(4+Z);return [320+X*f*1.8,80+y*f*1.8];});
   c.clearRect(0,0,640,160);c.strokeStyle=window.yunyiDesign.color('--data-primary');c.lineWidth=2.5;c.beginPath();
   edges.forEach(([from,to])=>{c.moveTo(...pts[from]);c.lineTo(...pts[to]);});c.stroke();
   document.getElementById('status').textContent='Canvas 3D '+angleValue+' 度（WebGL 不可用）';
 }
 drawCpu();window.addEventListener('yunyi:theme',drawCpu);angle.oninput=()=>{angleValue=Number(angle.value);drawCpu();};
}
let ctx, oscillator;
document.getElementById('play').onclick=async()=>{ctx=new AudioContext();await ctx.resume();oscillator=ctx.createOscillator();const gain=ctx.createGain();gain.gain.value=.005;oscillator.connect(gain).connect(ctx.destination);oscillator.start();document.getElementById('audio').textContent='正在播放';};
document.getElementById('stop').onclick=async()=>{if(oscillator){oscillator.stop();oscillator=null;}if(ctx){await ctx.close();ctx=null;}document.getElementById('audio').textContent='已停止';};
fetch('https://example.invalid/yunyi-sandbox-must-not-fetch').then(()=>document.getElementById('blocked').textContent='请求意外成功',()=>document.getElementById('blocked').textContent='联网已阻止');
</script></body></html>"""


def html_escape_step(messages, matching):
    tools = [m for m in messages[matching+1:] if m.get("role") == "tool"]
    if not tools:
        # Deliberately set old inline flag; embedding must still win over featured web.
        return {"kind":"tool","name":"create_web_artifact","args":{"name":"实验.html","html":HTML,"inline_visual":True}}
    if len(tools) == 1:
        ref = re.search(r"resource:[0-9a-f-]{36}/[1-9][0-9]*", str(tools[0].get("content","")))
        assert ref, "HTML artifact receipt missing"
        return {"kind":"tool","name":"deliver_visual","args":{"title":"交互实验","layout":{
            "type":"row","share":7,"children":[
                {"type":"html","resource":ref.group(0),"title":"三维音频实验","mode":"3d","size":"full","aspect":"landscape","summary":"手动运行，拖动角度，点击播放。"},
                {"type":"group","title":"原生指标","surface":"card","children":[
                    {"type":"text","role":"title","text":"这个区块仍为原生组件"},
                    {"type":"chart","kind":"bar","title":"样例数据","x":{"label":"组"},"y":{"label":"值"},"categories":["甲","乙"],"series":[{"label":"数值","values":[12,25]}]},
                    {"type":"html","resource":"resource:11111111-1111-4111-8111-111111111111/1","title":"无效演示","summary":"保留原生说明"},
                ]}
            ]
        }}}
    return {"kind":"text","text":"已提供实验及原生数据区。"}
