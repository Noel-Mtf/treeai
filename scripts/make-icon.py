"""TreeAI alkalmazásikon (build/icon.png) rajzolása PIL-lel."""
from PIL import Image, ImageDraw, ImageFilter
S = 1024
img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
# lekerekített, átlós zöld gradiens háttér
grad = Image.new('RGBA', (S, S))
px = grad.load()
c1, c2 = (26, 66, 50), (74, 140, 105)
for y in range(S):
    for x in range(S):
        t = (x * 0.45 + y * 0.55) / S
        px[x, y] = (int(c1[0] + (c2[0] - c1[0]) * t), int(c1[1] + (c2[1] - c1[1]) * t), int(c1[2] + (c2[2] - c1[2]) * t), 255)
mask = Image.new('L', (S, S), 0)
ImageDraw.Draw(mask).rounded_rectangle([40, 40, S - 40, S - 40], radius=230, fill=255)
img.paste(grad, (0, 0), mask)
d = ImageDraw.Draw(img)
# lombkorona: három egymásba olvadó kör, lágy fénnyel
glow = Image.new('RGBA', (S, S), (0, 0, 0, 0))
gd = ImageDraw.Draw(glow)
for (cx, cy, r) in [(512, 400, 200), (370, 500, 150), (654, 500, 150)]:
    gd.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(255, 255, 255, 255))
glow = glow.filter(ImageFilter.GaussianBlur(2))
img.paste(glow, (0, 0), glow)
d = ImageDraw.Draw(img)
# törzs
d.rounded_rectangle([478, 560, 546, 800], radius=28, fill=(250, 246, 235, 255))
# ágak
d.line([(512, 660), (420, 590)], fill=(250, 246, 235, 255), width=26)
d.line([(512, 640), (606, 574)], fill=(250, 246, 235, 255), width=26)
# talajív
d.arc([300, 760, 724, 900], 200, 340, fill=(255, 255, 255, 90), width=14)
# kis „AI” szikra a lombkorona tetején
def spark(cx, cy, r, col):
    d.polygon([(cx, cy - r), (cx + r * 0.28, cy - r * 0.28), (cx + r, cy), (cx + r * 0.28, cy + r * 0.28), (cx, cy + r), (cx - r * 0.28, cy + r * 0.28), (cx - r, cy), (cx - r * 0.28, cy - r * 0.28)], fill=col)
spark(712, 300, 58, (255, 226, 150, 255))
spark(650, 230, 24, (255, 240, 190, 220))
img = img.resize((512, 512), Image.LANCZOS)
img.save('build/icon.png')
print('build/icon.png', img.size)
