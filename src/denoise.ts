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

/** Limited gain after filtering, with a noise floor for nearly blank frames. */
export function liftShadows(gray:Uint8Array){
  let sum=0,square=0,count=0;
  for(let i=0;i<gray.length;i+=7){
    const value=gray[i];
    sum+=value;square+=value*value;count++;
  }
  if(!count)return gray;
  const mean=sum/count;
  const contrast=Math.sqrt(Math.max(0,square/count-mean*mean));
  if(mean>=80||contrast<5)return gray;
  const gain=1+Math.min(1,(80-mean)/42,(contrast-5)/6);
  for(let i=0;i<gray.length;i++)gray[i]=Math.min(255,Math.round(gray[i]*gain));
  return gray;
}
