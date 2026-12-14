// Shared (client + server) definitions for AI categorisation: providers, categories, presets.
import { z } from "zod";

/** "signalbase" = Signalbase AI: the platform's own provider (server env), no API key from the user. */
export const PROVIDER_KINDS = ["signalbase", "anthropic", "openai_compatible"] as const;
/** Signalbase AI tiers, stored as the model; "enhanced" is the Instansi plan's model enhancement. */
export const SIGNALBASE_TIERS = ["standard", "enhanced"] as const;
export type ProviderKind = (typeof PROVIDER_KINDS)[number];

/** Ready-made provider settings the admin can start from. */
export const PROVIDER_PRESETS = [
  { id: "signalbase", label: "Signalbase AI", kind: "signalbase", baseUrl: "", model: "standard" },
  { id: "claude", label: "Claude (Anthropic)", kind: "anthropic", baseUrl: "", model: "claude-opus-5-5" },
  { id: "deepseek", label: "DeepSeek", kind: "openai_compatible", baseUrl: "https://api.deepseek.com", model: "deepseek-chat" },
  { id: "openai", label: "OpenAI", kind: "openai_compatible", baseUrl: "https://api.openai.com/v1", model: "" },
  { id: "custom", label: "Lainnya (kompatibel OpenAI)", kind: "openai_compatible", baseUrl: "", model: "" },
] as const;

/** Short display name of a provider: "Claude", a preset name, or the endpoint host. */
export function providerLabel(kind: string, baseUrl: string | null | undefined) {
  if (kind === "signalbase") return "Signalbase AI";
  if (kind === "anthropic") return "Claude";
  const preset = PROVIDER_PRESETS.find((p) => p.baseUrl && baseUrl?.replace(/\/+$/, "") === p.baseUrl);
  if (preset) return preset.label;
  try { return new URL(baseUrl ?? "").host; } catch { return "Kompatibel OpenAI"; }
}

/** Grok, the only provider offered for AI labels. */
export const XAI_BASE_URL = "https://api.x.ai/v1";

/** The AI service a project uses. `keyId`: a key from the list on /ai (the panel's way). `apiKey`: one typed in (moved into
 *  the list later); with neither, the stored key stays. */
export const providerSchema = z.object({
  kind: z.enum(PROVIDER_KINDS),
  baseUrl: z.string().trim().url("Base URL tidak valid").max(300).or(z.literal("")).default(""),
  model: z.string().trim().min(2, "Model wajib diisi").max(100),
  apiKey: z.string().trim().max(400).default(""),
  keyId: z.string().uuid().nullable().default(null),
}).refine((p) => p.kind !== "openai_compatible" || !!p.baseUrl, { message: "Base URL wajib diisi", path: ["baseUrl"] })
  .refine((p) => !p.apiKey || !apiKeyProblem(p.kind, p.baseUrl, p.apiKey), { message: "API key penyedia AI tidak terlihat seperti API key", path: ["apiKey"] });

/** Why a provider key looks wrong, e.g. a password the browser autofilled; null when it looks fine. */
export function apiKeyProblem(kind: string, baseUrl: string, apiKey: string): string | null {
  const key = apiKey.trim();
  if (/\s/.test(key)) return "API key tidak boleh berisi spasi";
  if (key.length < 20) return "API key terlalu pendek. Pastikan yang ditempel API key, bukan kata sandi yang diisi otomatis oleh browser";
  const known = kind === "anthropic" || /(^|\.)(deepseek|openai)\.com/i.test(baseUrl);
  if (known && !key.startsWith("sk-")) return "API key Claude, DeepSeek, dan OpenAI diawali \"sk-\"";
  return null;
}
export type ProviderInput = z.infer<typeof providerSchema>;

/** Reserved category for items that fit none of the categories. */
/** Matches any stored category in a category filter. */
export const ANY_CATEGORY = "*";

/** Category filter: labels the model was unsure about (confidence below LOW_CONFIDENCE), not yet corrected. */
export const LOW_CONFIDENCE_FILTER = "~low";
export const LOW_CONFIDENCE = 0.6;

export const NO_CATEGORY = "none";

export const categorySchema = z.object({
  code: z.string().trim().regex(/^[A-Za-z0-9_-]{1,20}$/, "Kode hanya huruf, angka, - atau _").refine((c) => c.toLowerCase() !== NO_CATEGORY, "Kode 'none' sudah dipakai"),
  label: z.string().trim().min(2).max(80),
  description: z.string().trim().max(600).default(""),
});
export type Category = z.infer<typeof categorySchema>;

const categoryListSchema = z.array(categorySchema).min(2).max(30)
  .refine((list) => new Set(list.map((c) => c.code.toUpperCase())).size === list.length, "Kode kategori harus unik");

export const classifierInputSchema = z.object({
  provider: providerSchema,
  enabled: z.boolean().default(true),
  prompt: z.string().trim().min(10).max(6000),
  categories: categoryListSchema,
  /** Separate categories for online news; null = the same list as social media. */
  onlineCategories: categoryListSchema.nullable().default(null),
  /** Serve only labelled items through the API (and the key's data view). */
  labelledOnly: z.boolean().default(false),
  /** Second provider, tried when the main one fails a batch; null = none. Empty apiKey keeps the stored one. */
  fallback: providerSchema.nullable().default(null),
  /** Spending guards, in the provider's currency; need a provider with a balance API. */
  minBalance: z.number().min(0).max(100000).nullable().default(1),
  dailyBudget: z.number().min(0).max(100000).nullable().default(null),
  /** ISO date: label items published from here up to the present, then keep labelling new ones. null = everything. */
  startFrom: z.string().refine((v) => !Number.isNaN(Date.parse(v)), "Tanggal mulai tidak valid").nullable().default(null),
});
export type ClassifierInput = z.infer<typeof classifierInputSchema>;

/** The eight Quick Wins of the Kapolri 100-day "Polisi Bersama Masyarakat" programme. */
export const QUICK_WIN_PRESET: { prompt: string; categories: Category[] } = {
  prompt: [
    "Kamu mengklasifikasikan post media sosial dan berita online berbahasa Indonesia ke dalam salah satu dari delapan Quick Win program 100 hari Kapolri \"Polisi Bersama Masyarakat\".",
    "Pilih tepat satu kategori yang paling sesuai dengan pokok isi teks, bukan sekadar kata yang disebut. Bila teks tidak berkaitan dengan kepolisian atau tidak cocok dengan kategori mana pun, pilih \"none\".",
    "Contoh: keluhan pungli saat membuat SIM masuk QW6; laporan kasus judi online masuk QW3; patroli malam atau tawuran masuk QW1.",
    // The same telling-apart rules as the pbm questionnaire labelling (label audit 16 Nov 2026): without them the model guesses from the QW NAME.
    "Aturan pembeda (pakai isi definisi, bukan nama program):",
    "- QW8 HANYA bila membahas BBM ilegal/penimbunan BBM, tambang ilegal, kejahatan ekonomi, TPPO, korupsi di luar Polri, penyelundupan, pencucian uang, KUHP/KUHAP baru, atau olah TKP ilmiah. Keadilan umum, \"hukum tanpa pandang bulu\", oknum, atau pemecatan anggota bukan QW8.",
    "- QW7 HANYA bila menyebut Bhabinkamtibmas, Polsek (siaga, kemampuan, personel, sarana) atau penataan personel/anggaran Polres-Polsek. \"Polisi hadir/dekat dengan masyarakat\" atau \"humanis\" saja adalah QW1.",
    "- QW4 untuk penerimaan laporan dan respons awal (110, cepat datang ke TKP, SPKT, laporan cepat ditanggapi). QW5 HANYA untuk kelanjutan perkara setelah laporan diterima (SP2HP, perkembangan perkara, perkara mangkrak, gelar perkara, keadilan restoratif).",
    "- QW6 untuk pungli, suap, KKN, oknum, pelanggaran atau pemecatan anggota, Propam, dan layanan SIM/SKCK/tilang.",
    "- QW3 HANYA untuk judi, pinjol ilegal, penipuan, atau kejahatan siber; aplikasi atau layanan digital Polri bukan QW3.",
    "- Post yang hanya memuji atau mempromosikan program secara umum tanpa membahas isi salah satu kategori: \"none\".",
  ].join("\n"),
  categories: [
    { code: "QW1", label: "Ruang Publik Aman", description: "Kehadiran polisi di ruang publik: pengaturan lalu lintas, patroli, kegiatan bersama warga di sekolah dan rumah ibadah, premanisme, kejahatan jalanan, tawuran, gangguan kamtibmas." },
    { code: "QW2", label: "Pemulihan Kawasan Narkoba", description: "Peredaran dan penindakan narkoba, jaringan bandar, kampung narkoba, rehabilitasi pengguna, penyuluhan bahaya narkoba." },
    { code: "QW3", label: "Bersih Judi Daring dan Penipuan Digital", description: "Judi online, pinjol ilegal, penipuan daring, pemblokiran situs atau rekening, patroli siber, edukasi anti judi dan penipuan." },
    { code: "QW4", label: "110 Respons Cepat, SPKT Ramah Korban", description: "Panggilan darurat 110, kecepatan polisi datang ke TKP, pelayanan laporan di SPKT, layanan ramah perempuan dan anak." },
    { code: "QW5", label: "Perkara Terlacak dan SP2HP Pasti", description: "Perkembangan penanganan perkara, SP2HP, laporan yang mandek, gelar perkara, keadilan restoratif." },
    { code: "QW6", label: "Bersih ke Dalam", description: "Integritas anggota: pungli SIM, SKCK, dan tilang, calo, pelanggaran atau perilaku oknum polisi, Propam, pengaduan Dumas." },
    { code: "QW7", label: "Polres Kuat, Polsek Tangguh", description: "Bhabinkamtibmas di desa, penataan dan ketersediaan personel Polres-Polsek sesuai beban kerja, Polsek siaga 24 jam, rembuk warga dan penyelesaian perkara ringan di tingkat lokal." },
    { code: "QW8", label: "KUHP/KUHAP Siap dan Scientific Crime Investigation", description: "KUHP dan KUHAP baru, BBM ilegal, kejahatan ekonomi, TPPO, korupsi, penyelundupan, pencucian uang, olah TKP ilmiah, identifikasi korban." },
  ],
};

/** The category list used for one media type: online news may have its own, otherwise the shared one. */
export const categoriesForType = (c: { categories: unknown; onlineCategories?: unknown }, type: "social" | "online") =>
  type === "online" && c.onlineCategories != null ? c.onlineCategories : c.categories;
