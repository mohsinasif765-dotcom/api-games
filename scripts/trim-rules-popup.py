from PIL import Image
import numpy as np

src = r'd:\game\api-games\public\teen-patti\teen_patti_rules_popup.webp'
im = Image.open(src).convert('RGBA')
arr = np.array(im)
r, g, b, a = arr[:, :, 0], arr[:, :, 1], arr[:, :, 2], arr[:, :, 3]

# Black/near-black content hole -> transparent
dark = (r < 18) & (g < 18) & (b < 18) & (a > 200)
arr[dark, 3] = 0

out = Image.fromarray(arr, 'RGBA')

alpha = arr[:, :, 3]
ys, xs = np.where(alpha > 8)
if len(xs):
    pad = 4
    left = max(0, int(xs.min()) - pad)
    right = min(arr.shape[1], int(xs.max()) + pad + 1)
    top = max(0, int(ys.min()) - pad)
    bottom = min(arr.shape[0], int(ys.max()) + pad + 1)
    out = out.crop((left, top, right, bottom))

out_path = r'd:\game\api-games\public\teen-patti\teen_patti_rules_popup.webp'
out.save(out_path, 'WEBP', quality=95, method=6)
out.save(r'C:\Users\dell\AppData\Local\Temp\cursor\screenshots\rules_popup_trimmed.png')
print('saved', out.size, 'transparent_px', int((np.array(out)[:, :, 3] == 0).sum()))
