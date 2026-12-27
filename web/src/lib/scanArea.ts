// Which part of the camera picture is read. The video fills its box (object-fit: cover), so part of the picture is cut off;
// the frame drawn on the screen and the part that is read must be the same place.
export const BAND = { w: 0.9, h: 0.5 };   // the frame: share of the box, centred
const MAX_W = 1600;                       // enough for the small barcode on the invoice, still quick on older phones

export type Area = { sx: number; sy: number; sw: number; sh: number; w: number; h: number };

/** The area in the camera's own pixels (sx…sh) and the size to read it at (w, h): full sharpness, never the small size on the screen.
 *  Bars are looked for around the middle of the area, so turns alternate: the whole frame, its upper half, its lower half. */
export function scanArea(video: { w: number; h: number }, box: { w: number; h: number }, turn = 0): Area {
    const scale = Math.max(box.w / video.w, box.h / video.h);
    const sw = (box.w * BAND.w) / scale, full = (box.h * BAND.h) / scale;
    const half = turn % 3;
    const top = (video.h - full) / 2;
    const sh = half ? full / 2 : full, sy = half === 2 ? top + full / 2 : top;
    const shrink = Math.min(1, MAX_W / sw);
    return { sx: (video.w - sw) / 2, sy, sw, sh, w: Math.round(sw * shrink), h: Math.round(sh * shrink) };
}
