import {AuthError} from './gym-auth';
export async function readLimitedBytes(req:Request,limit:number):Promise<Uint8Array<ArrayBuffer>>{
 if(Number(req.headers.get('content-length')||0)>limit)throw new AuthError(413,'La richiesta è troppo grande.');
 const reader=req.body?.getReader();if(!reader)return new Uint8Array(0);
 const parts:Uint8Array[]=[];let length=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;length+=value.byteLength;if(length>limit){await reader.cancel();throw new AuthError(413,'La richiesta è troppo grande.');}parts.push(value);}}
 finally{reader.releaseLock();}
 const bytes=new Uint8Array(length);let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.length;}
 return bytes;
}
export async function readLimitedJson(req:Request,limit=8192):Promise<unknown>{
 const bytes=await readLimitedBytes(req,limit);
 return JSON.parse(new TextDecoder().decode(bytes));
}
