import { describe, expect, it } from "vitest";
import { readAttachmentReminders, resolveAttachmentReminders, writeAttachmentReminders } from "../src/composerAttachmentDraft";

const original = {kind:"analysis" as const,name:"销售.csv",size:12};
const image = {kind:"image" as const,name:"凭证.png",size:7};

describe("attachment draft reminders", () => {
  it("remembers only metadata across reload and clears it when dismissed", () => {
    const data = new Map<string,string>();
    const storage = {getItem:(key:string)=>data.get(key) ?? null,setItem:(key:string,value:string)=>data.set(key,value),
      removeItem:(key:string)=>data.delete(key)} as unknown as Storage;
    const loaded = {...original,content_base64:"NEVER_PERSIST",preview:"data:image/png,NEVER_PERSIST",path:"/local/path"};
    writeAttachmentReminders(storage,[loaded,image]);
    expect(JSON.stringify([...data.values()])).not.toMatch(/NEVER_PERSIST|local\/path|preview/);
    expect(readAttachmentReminders(storage)).toEqual([original,image]);
    writeAttachmentReminders(storage,[]);
    expect(readAttachmentReminders(storage)).toEqual([]);
  });

  it("only removes reselected reminders once, without silently substituting a different file", () => {
    expect(resolveAttachmentReminders([original,image,original],[original,{...image,size:8}])).toEqual([image,original]);
    expect(resolveAttachmentReminders([original],[{...original,kind:"image"}])).toEqual([original]);
  });
});
