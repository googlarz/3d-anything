// Use a private staging canvas so the destination can keep its 2D context
// across unsupported devices, shader failures and WebGL context loss.
export function depthGPU(w:number,h:number,color:ImageData,depth:ImageData){
  if(typeof WebGL2RenderingContext==='undefined')return;
  const surface=document.createElement('canvas');
  surface.width=w;
  surface.height=h;
  const gl=surface.getContext('webgl2',{antialias:false,depth:false,premultipliedAlpha:false});
  if(!gl)return;
  const program=gl.createProgram();
  if(!program)return;
  const textures:WebGLTexture[]=[];
  function dispose(){
    for(const texture of textures)gl!.deleteTexture(texture);
    gl!.deleteProgram(program);
    surface.width=surface.height=0;
  }
  try{
    function attach(type:number,source:string){
      const shader=gl!.createShader(type);
      if(!shader)throw Error('Shader unavailable');
      gl!.shaderSource(shader,source);
      gl!.compileShader(shader);
      gl!.attachShader(program!,shader);
      gl!.deleteShader(shader);
    }
    attach(gl.VERTEX_SHADER,`#version 300 es
      out vec2 uv;
      void main(){
        vec2 p=vec2(gl_VertexID==1?2.:0.,gl_VertexID==2?2.:0.);
        uv=vec2(p.x,1.-p.y);
        gl_Position=vec4(p*2.-1.,0.,1.);
      }`);
    attach(gl.FRAGMENT_SHADER,`#version 300 es
      precision highp float;
      in vec2 uv;
      uniform sampler2D imageTex,depthTex;
      uniform vec2 shift;
      out vec4 result;
      void main(){
        float z=texture(depthTex,uv).r*2.-1.;
        result=texture(imageTex,uv+shift*z);
      }`);
    gl.linkProgram(program);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error('Depth shader unavailable');
    gl.useProgram(program);
    gl.disable(gl.DITHER);
    for(const [unit,data] of [color,depth].entries()){
      const texture=gl.createTexture();
      if(!texture)throw Error('Texture unavailable');
      textures.push(texture);
      gl.activeTexture(gl.TEXTURE0+unit);
      gl.bindTexture(gl.TEXTURE_2D,texture);
      const filter=unit===0?gl.LINEAR:gl.NEAREST;
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,filter);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,filter);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,data.data);
      gl.uniform1i(gl.getUniformLocation(program,unit?'depthTex':'imageTex'),unit);
    }
    const shift=gl.getUniformLocation(program,'shift');
    if(!shift||gl.getError()!==gl.NO_ERROR)throw Error('Depth setup failed');
    return {dispose,draw(ctx:CanvasRenderingContext2D,x:number,y:number){
      if(gl.isContextLost())return false;
      gl.uniform2f(shift,x/w,y/h);
      gl.drawArrays(gl.TRIANGLES,0,3);
      ctx.save();
      ctx.globalCompositeOperation='copy';
      ctx.drawImage(surface,0,0);
      ctx.restore();
      return true;
    }};
  }catch{
    dispose();
    return;
  }
}
