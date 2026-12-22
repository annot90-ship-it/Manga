#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
const [manifestArg,rootArg="."]=process.argv.slice(2);
if(!manifestArg){console.error("Usage: node scripts/validate-manga-ai-dataset.mjs <manifest.jsonl> [dataset-root]");process.exit(2)}
const root=path.resolve(rootArg),errors=[],ids=new Set(),pageGroups=new Map();
const stats={samples:0,confirmed:0,trainableSamples:0,review:0,predictions:0,rejected:0,speakers:new Set(),people:new Set(),kinds:{},splitGroups:new Set()};
const exists=p=>{try{return fs.statSync(p).isFile()}catch{return false}};
for(const [i,raw] of fs.readFileSync(manifestArg,"utf8").split(/\r?\n/).entries()){
 const line=i+1;if(!raw.trim()||raw.trimStart().startsWith("#"))continue;
 let r;try{r=JSON.parse(raw)}catch(e){errors.push("L"+line+": invalid JSON: "+e.message);continue}
 stats.samples++;const fail=m=>errors.push("L"+line+": "+m);
 if(r.schema_version!=="1.0.0")fail("schema_version must be 1.0.0");
 for(const k of ["sample_id","page_id","image","split_group"])if(typeof r[k]!=="string"||!r[k].trim())fail(k+" is required");
 if(ids.has(r.sample_id))fail("duplicate sample_id "+r.sample_id);ids.add(r.sample_id);
 if(r.page_id&&r.split_group){const old=pageGroups.get(r.page_id);if(old&&old!==r.split_group)fail("page_id appears in multiple split_group values");else pageGroups.set(r.page_id,r.split_group)}
 if(typeof r.image==="string"){if(path.isAbsolute(r.image)||r.image.split(/[\\/]/).includes(".."))fail("image path must be relative");else if(!exists(path.resolve(root,r.image)))fail("image not found: "+r.image)}
 const pts=r.region?.polygon;
 if(!Array.isArray(pts)||pts.length<3||pts.some(p=>!Array.isArray(p)||p.length!==2||p.some(v=>!Number.isFinite(v)||v<0||v>1)))fail("region.polygon needs >=3 normalized [x,y] points");
 const kinds=["speech_bubble","spiky_bubble","narrator_panel","system_panel","free_text","text_glyphs","face","ignore_region","unknown"];
 if(!kinds.includes(r.region?.kind))fail("invalid region.kind");
 if(typeof r.transcript?.text!=="string")fail("transcript.text must be a string");
 if(!["confirmed","needs_review","prediction","rejected"].includes(r.transcript?.status))fail("invalid transcript.status");
 if(!["user_annotation","user_correction","imported_annotation","teacher_proposal"].includes(r.source?.kind))fail("invalid source.kind");
 if(typeof r.source?.confirmed_by_user!=="boolean")fail("source.confirmed_by_user must be boolean");
 if(r.source?.kind==="teacher_proposal"&&(r.transcript?.status==="confirmed"||r.source?.confirmed_by_user===true))fail("teacher_proposal cannot be marked as user-confirmed ground truth");
 const userConfirmed=r.transcript?.status==="confirmed"&&r.source?.confirmed_by_user===true&&r.source?.kind!=="teacher_proposal";
 if(userConfirmed&&r.transcript.text.trim())stats.confirmed++;
 if(userConfirmed&&(r.transcript.text.trim()||["face","ignore_region"].includes(r.region?.kind))){
  stats.trainableSamples++;
  if(r.split_group)stats.splitGroups.add(r.split_group);
 }
 if(r.transcript?.status==="needs_review")stats.review++;
 if(r.transcript?.status==="prediction")stats.predictions++;
 if(r.transcript?.status==="rejected")stats.rejected++;
 if(r.speaker?.status==="confirmed"&&r.speaker.id)stats.speakers.add(r.speaker.id);
 if(r.person?.status==="confirmed"&&r.person.id)stats.people.add(r.person.id);
 const k=r.region?.kind||"invalid";stats.kinds[k]=(stats.kinds[k]||0)+1;
}
const independentGroups=stats.splitGroups.size;
const trainingReady=stats.trainableSamples>0&&independentGroups>=3;
console.log(JSON.stringify({schema:"1.0.0",samples:stats.samples,confirmed_transcripts:stats.confirmed,trainable_samples:stats.trainableSamples,needs_review:stats.review,predictions:stats.predictions,rejected:stats.rejected,confirmed_speakers:stats.speakers.size,confirmed_people:stats.people.size,region_kinds:stats.kinds,pages:pageGroups.size,independent_split_groups:independentGroups,minimum_split_groups:3,trainable:trainingReady},null,2));
if(errors.length){console.error(errors.join("\n"));process.exit(1)}
if(!trainingReady){
 console.error(stats.trainableSamples===0
  ?"No user-confirmed training samples: NOT TRAINING READY."
  :"Need at least 3 independent split_group values with confirmed samples: NOT TRAINING READY.");
 process.exitCode=3;
}
