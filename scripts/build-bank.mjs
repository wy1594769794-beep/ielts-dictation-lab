import { readdirSync,readFileSync } from "node:fs";
export function buildBank(){
  const files=readdirSync("public/audio/v11").filter(name=>name.endsWith(".mp3")).sort();
  const parts=[];
  const offsets={};
  let total=0;
  for(const file of files){
    const bytes=readFileSync("public/audio/v11/"+file);
    offsets[file]=[total,bytes.length];
    parts.push(bytes);total+=bytes.length;
  }
  const header=Buffer.from(JSON.stringify(offsets));
  const size=Buffer.alloc(4);size.writeUInt32LE(header.length);
  return Buffer.concat([size,header,...parts]);
}
