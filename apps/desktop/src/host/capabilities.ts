export const browserClient = () => typeof document !== "undefined" && document.querySelector('meta[name="yunyi-client"][content="web"]') !== null;
export const mobileClient = () => typeof document !== "undefined" && document.querySelector('meta[name="yunyi-client"][content="android"]') !== null;

export function connectionNotice(offline: boolean) {
  if (mobileClient()) return offline ? "与电脑的局域网连接已断开。" : "请确认电脑云仪服务已开启且手机连接同一网络。";
  if (browserClient()) return offline ? "网页连接已断开。若服务重启，请从云仪桌面重新打开网页端。" : "请从云仪桌面或命令行重新打开网页端。";
  return offline ? "本地核心已断开。" : "请从云仪桌面程序连接本地核心。";
}
