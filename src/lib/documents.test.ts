import {it,expect} from "vitest";
import {decodeText,pdfLines,wordXml} from "./documents";
import {extract} from "./importer";

it("reads split runs and Chinese notes without creating extra terms from XML",()=>{
 const xml='<w:document xmlns:w="urn:word"><w:body><w:p><w:r><w:t>im</w:t></w:r><w:r><w:t>age 形象 ★</w:t></w:r></w:p><w:p><w:r><w:t>clouds</w:t></w:r></w:p></w:body></w:document>';
 const rows=extract(wordXml(xml),"Word");
 expect(rows[0]).toMatchObject({term:"image",star:true,notes:"形象"});
 expect(rows.map(r=>r.term)).toEqual(["image","clouds"]);
});
it("reassembles PDF fragments, columns and lines",()=>{
 const part=(str:string,x:number,y:number,width:number)=>({str,transform:[12,0,0,12,x,y],width});
 const text=pdfLines([part("poll",0,90,20),part("ution",20,90,22),part("society",100,90,40),part("in advance",0,64,45)]);
 expect(extract(text,"PDF").map(r=>r.term)).toEqual(["pollution","society","in advance"]);
});
it("reads Chinese word lists in UTF-8, UTF-16 and GB18030",()=>{
 expect(decodeText(new TextEncoder().encode("image 形象"))).toBe("image 形象");
 expect(decodeText(new Uint8Array([0xff,0xfe,0x62,0x5f,0x61,0x8c]))).toBe("形象");
 expect(decodeText(new Uint8Array([0xd0,0xce,0xcf,0xf3]))).toBe("形象");
});
