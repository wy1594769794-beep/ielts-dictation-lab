import {it,expect} from "vitest";
import {extract,fold} from "./importer";
import {identity,coreByKey,referenceTerms,variants} from "./identity";
import {evaluateAnswer} from "./domain";
import {voiceFor} from "./voice";

it("keeps real terms, qualifiers, stars and related forms",()=>{
 const rows=extract("image 形象 🌟\nrelative (adj+n)\nidentification = recognition\nreception - receptionist\nsocial - society\nclouds\nin advance\nserve as\nrely on\npollution convenient tailor");
 expect(rows.map(r=>r.term)).toEqual(["image","relative","identification","recognition","reception","receptionist","social","society","clouds","in advance","serve as","rely on","pollution","convenient","tailor"]);
 expect(rows[0]).toMatchObject({notes:"形象",star:true});
 expect(rows[1].partOfSpeech).toBe("adjective / noun");
 expect(rows[2].related).toEqual(["recognition"]);
 expect(rows[5].related).toEqual(["reception"]);
 expect(extract("Notes\nclo…","Image",39)).toMatchObject([{term:"clo",needs:true}]);
});
it("merges only verified variants, keeps distinct forms and reference identities",()=>{
 expect(identity("  In   ADVANCE ")).toBe("in advance");
 expect(coreByKey.get(identity("Military"))?.id).toBe("core-121");
 expect(referenceTerms.has("convenient")).toBe(true);
 expect(fold(extract("harbour\nharbor\nJewellery\njewelry")).length).toBe(2);
 expect(evaluateAnswer("harbor","harbour",variants("harbour")).isCorrect).toBe(true);
 for(const pair of ["cloud clouds","affect effect","psychology psychologist","pollution pollutant","social society","identification recognition"])expect(new Set(pair.split(" ").map(identity)).size).toBe(2);
 expect(voiceFor("pollution").assets["en-US"]?.path).toContain("v11");
 expect(voiceFor("xyzzyxyzzy").assets["en-US"]).toBeUndefined();
});
