// Procedural grayscale test pattern. No network, webcam, or photo redistribution.
export function portrait(frame, cx, cy, scale) {
  for (let i = 0; i < frame.length; i++) {
    const x = Math.abs(i % 256 - cx) / scale, y = ((i >> 8) - cy) / scale;
    const radius = x*x*1.3 + y*y;
    if (radius >= .27) continue;
    let value = 180 - radius*180;
    if (y < -.4 + .3*x) value = 25;
    if ((x-.17)**2*2 + (y+.13)**2*8 < .020) value = 55;
    if ((x-.16)**2 + (y+.13)**2 < .0019) value = 5;
    if ((x-.05)**2 + (y-.08)**2*5 < .003) value = 110;
    if (x < .045 && y < .03 && y > -.10) value = 225;
    if (x < .16 && Math.abs(y-.22+x*x) < .025) value = 65;
    frame[i] = value;
  }
  return frame;
}
