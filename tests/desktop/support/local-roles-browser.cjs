/** Production frontend against separate Server, Worker and desktop adapter processes. */
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { runRoleBrowser } = require("./role-browser.cjs");

runRoleBrowser(async ({ open, serverProc, launch, health, wait }) => {
    const desktop=await open(1440), narrow=await open(620);
    const text="画柱状图：甲 10、乙 20、丙 30，只用这些数值，不联网。";
    await desktop.getByRole("textbox",{name:"消息"}).fill(text);
    await desktop.getByRole("button",{name:"发送",exact:true}).click();
    await desktop.locator(".panel-chart").first().waitFor({timeout:30000});
    await narrow.locator(".panel-chart").first().waitFor({timeout:30000});
    if(process.env.YUNYI_ROLE_EVIDENCE){
      fs.mkdirSync(process.env.YUNYI_ROLE_EVIDENCE,{recursive:true});
      await desktop.screenshot({path:path.join(process.env.YUNYI_ROLE_EVIDENCE,"roles-wide.png")});
      await narrow.screenshot({path:path.join(process.env.YUNYI_ROLE_EVIDENCE,"roles-narrow.png")});
    }
    // Closing one renderer neither kills the independent adapter's sibling
    // roles nor drops the other renderer's current answer.
    await desktop.close();
    assert((await health()).status.worker.online);
    assert.equal(await narrow.locator(".panel-chart").count(),1);
    await narrow.getByRole("textbox",{name:"消息"}).fill("查看后台任务");
    await narrow.getByRole("button",{name:"发送",exact:true}).click();
    await narrow.getByRole("region",{name:"后台任务",exact:true}).waitFor();
    const before=await health();
    const exited=new Promise(resolve=>serverProc.once("exit",resolve));
    const stopped=await fetch("http://127.0.0.1:"+before.descriptor.port+"/v1/control/server",{
      method:"POST",headers:{Authorization:"Bearer "+before.descriptor.client_token}
    });
    assert(stopped.ok);
    await Promise.race([exited,delay(15000).then(()=>{throw Error("服务器未退出");})]);
    await narrow.getByText("本地核心已连接",{exact:true}).waitFor({state:"hidden",timeout:15000});
    launch("server");
    await wait(async()=>{const next=await health();return next?.descriptor.epoch!==before.descriptor.epoch && next?.status.worker.online;});
    await narrow.getByText("本地核心已连接",{exact:true}).waitFor({timeout:30000});
    await narrow.getByRole("button",{name:"返回对话",exact:true}).first().click();
    await narrow.locator(".panel-chart").first().waitFor({timeout:15000});
    console.log("PASS 生产 React + 实际三角色进程：双客户端同步原生柱图、关闭一端、后台任务入口、服务重启重连恢复");
});
