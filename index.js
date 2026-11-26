require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { Client, GatewayIntentBits, EmbedBuilder } = require('discord.js');
const { fetchEpic, fetchSteam, fetchGamerPower } = require('./sources');
const { launcherUrl } = require('./redirect');

const DRY = process.argv.includes('--dry'); // تجربة بدون ديسكورد
const CHANNEL_ID = process.env.CHANNEL_ID;
const INTERVAL_MIN = Number(process.env.CHECK_INTERVAL_MIN || 30);
const MIN_DISCOUNT = Number(process.env.MIN_DISCOUNT || 50); // أقل نسبة خصم تُرسل
const MAX_DISCOUNTS = Number(process.env.MAX_DISCOUNTS_PER_CYCLE || 8);
const SEEN_FILE = path.join(__dirname, 'seen.json');

const seen = new Set(fs.existsSync(SEEN_FILE) ? JSON.parse(fs.readFileSync(SEEN_FILE, 'utf8')) : []);
const saveSeen = () => fs.writeFileSync(SEEN_FILE, JSON.stringify([...seen].slice(-3000)));

const KIND = {
  'free-temp': { label: '🎁 مجانية لفترة محدودة', color: 0x2ecc71 },
  'free-forever': { label: '♾️ مجانية للأبد', color: 0x3498db },
  discount: { label: '🔥 خصم', color: 0xe67e22 },
};

function buildEmbed(g) {
  const k = KIND[g.kind];
  const e = new EmbedBuilder()
    .setTitle(g.title)
    .setURL(launcherUrl(g.launcher) || g.url)
    .setColor(k.color)
    .setDescription(
      `**${k.label}** على **${g.store}**` +
        (launcherUrl(g.launcher) ? `\n[افتح بالموقع](${g.url})` : '')
    )
    .addFields({ name: 'المتجر', value: g.store, inline: true });
  if (g.kind === 'discount') {
    e.addFields(
      { name: 'الخصم', value: `${g.discount}%`, inline: true },
      { name: 'السعر', value: `~~${g.originalPrice}~~ ← **${g.finalPrice}**`, inline: true }
    );
  } else if (g.originalPrice) {
    e.addFields({ name: 'كان بسعر', value: `~~${g.originalPrice}~~`, inline: true });
  }
  if (g.endsAt) {
    e.addFields({
      name: 'ينتهي',
      value: `<t:${Math.floor(new Date(g.endsAt).getTime() / 1000)}:R>`,
      inline: true,
    });
  }
  if (g.image) e.setImage(g.image);
  return e;
}

async function collect() {
  const results = await Promise.allSettled([fetchEpic(), fetchSteam(), fetchGamerPower()]);
  const names = ['Epic', 'Steam', 'GamerPower'];
  let all = [];
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') all.push(...r.value);
    else console.error(`[${names[i]}] فشل الجلب:`, r.reason.message);
  });

  // إزالة التكرار: نفس اللعبة المجانية على ستيم من مصدرين
  const titles = new Set();
  all = all.filter((g) => {
    if (g.kind === 'discount') return true;
    const t = `${g.store}:${g.title.toLowerCase()}`;
    if (titles.has(t)) return false;
    titles.add(t);
    return true;
  });

  const fresh = all.filter((g) => !seen.has(g.key));
  const free = fresh.filter((g) => g.kind !== 'discount');
  const discounts = fresh
    .filter((g) => g.kind === 'discount' && g.discount >= MIN_DISCOUNT)
    .sort((a, b) => b.discount - a.discount)
    .slice(0, MAX_DISCOUNTS);
  return [...free, ...discounts];
}

async function cycle(client) {
  try {
    const items = await collect();
    console.log(`[${new Date().toLocaleString()}] عروض جديدة: ${items.length}`);
    if (DRY) {
      items.forEach((g) => console.log(`- [${g.kind}] ${g.store} | ${g.title} | ${g.discount}% | ${g.url}`));
      return;
    }
    const channel = await client.channels.fetch(CHANNEL_ID);
    for (const g of items) {
      await channel.send({ embeds: [buildEmbed(g)] });
      seen.add(g.key);
      saveSeen();
      await new Promise((r) => setTimeout(r, 1500)); // تجنب الـ rate limit
    }
  } catch (err) {
    console.error('خطأ في الدورة:', err);
  }
}

if (DRY) {
  cycle(null);
} else {
  if (!process.env.DISCORD_TOKEN || !CHANNEL_ID) {
    console.error('حط DISCORD_TOKEN و CHANNEL_ID في ملف .env');
    process.exit(1);
  }
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  client.once('ready', () => {
    console.log(`البوت شغال: ${client.user.tag}`);    cycle(client);
    setInterval(() => cycle(client), INTERVAL_MIN * 60 * 1000);
  });
  client.login(process.env.DISCORD_TOKEN);
}
