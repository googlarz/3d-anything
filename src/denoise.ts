/** Spatial, not temporal, filtering avoids ghosting behind moving targets.
 * Both tracking resolutions use the same normalized 3x3 binomial kernel.
 */
export function denoise(src:Uint8Array,w:number,h:number,out:Uint8Array){
  out.set(src);
  for(let y=1;y<h-1;y++){
    for(let i=y*w+1,end=(y+1)*w-1;i<end;i++){
      out[i]=(4*src[i]+2*(src[i-1]+src[i+1]+src[i-w]+src[i+w])+
        src[i-w-1]+src[i-w+1]+src[i+w-1]+src[i+w+1]+8)>>4;
    }
  }
  return out;
}
