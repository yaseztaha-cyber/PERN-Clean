export interface CropOption {
  id: string;
  label: string;
  labelAr: string;
  category: string;
}

export interface CropCategory {
  en: string;
  ar: string;
}

export const CROP_CATEGORIES: CropCategory[] = [
  { en: 'Cereals & Grains', ar: 'الحبوب' },
  { en: 'Legumes & Pulses', ar: 'البقوليات' },
  { en: 'Oilseeds', ar: 'الزيوت' },
  { en: 'Fiber & Industrial', ar: 'الألياف والصناعية' },
  { en: 'Vegetables', ar: 'الخضروات' },
  { en: 'Fruits & Orchards', ar: 'الفواكه والبساتين' },
  { en: 'Forage & Fodder', ar: 'الأعلاف' },
  { en: 'Spices & Herbs', ar: 'التوابل والأعشاب' },
  { en: 'Other', ar: 'أخرى' },
];

export const CROPS: CropOption[] = [
  { id: 'wheat', label: 'Wheat', labelAr: 'قمح', category: 'Cereals & Grains' },
  { id: 'maize', label: 'Maize / Corn', labelAr: 'ذرة شامية', category: 'Cereals & Grains' },
  { id: 'rice', label: 'Rice', labelAr: 'أرز', category: 'Cereals & Grains' },
  { id: 'barley', label: 'Barley', labelAr: 'شعير', category: 'Cereals & Grains' },
  { id: 'sorghum', label: 'Sorghum', labelAr: 'ذرة رفيعة', category: 'Cereals & Grains' },
  { id: 'millet', label: 'Millet', labelAr: 'دخن', category: 'Cereals & Grains' },
  { id: 'oats', label: 'Oats', labelAr: 'شوفان', category: 'Cereals & Grains' },
  { id: 'rye', label: 'Rye', labelAr: 'جاودار', category: 'Cereals & Grains' },
  { id: 'triticale', label: 'Triticale', labelAr: 'تريتيكال', category: 'Cereals & Grains' },
  { id: 'quinoa', label: 'Quinoa', labelAr: 'كينوا', category: 'Cereals & Grains' },
  { id: 'fava_bean', label: 'Fava Bean', labelAr: 'فول', category: 'Legumes & Pulses' },
  { id: 'common_bean', label: 'Common Bean', labelAr: 'فاصولياء', category: 'Legumes & Pulses' },
  { id: 'soybean', label: 'Soybean', labelAr: 'فول الصويا', category: 'Legumes & Pulses' },
  { id: 'lentil', label: 'Lentil', labelAr: 'عدس', category: 'Legumes & Pulses' },
  { id: 'chickpea', label: 'Chickpea', labelAr: 'حمص', category: 'Legumes & Pulses' },
  { id: 'pea', label: 'Pea', labelAr: 'بازلاء', category: 'Legumes & Pulses' },
  { id: 'cowpea', label: 'Cowpea', labelAr: 'لوبيا', category: 'Legumes & Pulses' },
  { id: 'lupin', label: 'Lupin', labelAr: 'ترمس', category: 'Legumes & Pulses' },
  { id: 'peanut', label: 'Peanut', labelAr: 'فول سوداني', category: 'Legumes & Pulses' },
  { id: 'sunflower', label: 'Sunflower', labelAr: 'دوار الشمس', category: 'Oilseeds' },
  { id: 'sesame', label: 'Sesame', labelAr: 'سمسم', category: 'Oilseeds' },
  { id: 'canola', label: 'Canola / Rapeseed', labelAr: 'كانولا / بذرة اللفت', category: 'Oilseeds' },
  { id: 'flaxseed', label: 'Flaxseed', labelAr: 'بذور الكتان', category: 'Oilseeds' },
  { id: 'safflower', label: 'Safflower', labelAr: 'قرطم', category: 'Oilseeds' },
  { id: 'mustard', label: 'Mustard', labelAr: 'خردل', category: 'Oilseeds' },
  { id: 'cotton', label: 'Cotton', labelAr: 'قطن', category: 'Fiber & Industrial' },
  { id: 'sugarcane', label: 'Sugarcane', labelAr: 'قصب السكر', category: 'Fiber & Industrial' },
  { id: 'sugar_beet', label: 'Sugar Beet', labelAr: 'بنجر السكر', category: 'Fiber & Industrial' },
  { id: 'flax', label: 'Flax', labelAr: 'كتتان', category: 'Fiber & Industrial' },
  { id: 'jute', label: 'Jute', labelAr: 'جوت', category: 'Fiber & Industrial' },
  { id: 'tomato', label: 'Tomato', labelAr: 'طماطم', category: 'Vegetables' },
  { id: 'potato', label: 'Potato', labelAr: 'بطاطس', category: 'Vegetables' },
  { id: 'sweet_potato', label: 'Sweet Potato', labelAr: 'بطاطا حلوة', category: 'Vegetables' },
  { id: 'onion', label: 'Onion', labelAr: 'بصل', category: 'Vegetables' },
  { id: 'garlic', label: 'Garlic', labelAr: 'ثوم', category: 'Vegetables' },
  { id: 'cucumber', label: 'Cucumber', labelAr: 'خيار', category: 'Vegetables' },
  { id: 'zucchini', label: 'Zucchini', labelAr: 'كوسا', category: 'Vegetables' },
  { id: 'eggplant', label: 'Eggplant', labelAr: 'باذنجان', category: 'Vegetables' },
  { id: 'pepper', label: 'Pepper', labelAr: 'فلفل', category: 'Vegetables' },
  { id: 'okra', label: 'Okra', labelAr: 'بامية', category: 'Vegetables' },
  { id: 'cabbage', label: 'Cabbage', labelAr: 'ملفوف', category: 'Vegetables' },
  { id: 'cauliflower', label: 'Cauliflower', labelAr: 'قرنبيط', category: 'Vegetables' },
  { id: 'broccoli', label: 'Broccoli', labelAr: 'بروكلي', category: 'Vegetables' },
  { id: 'lettuce', label: 'Lettuce', labelAr: 'خس', category: 'Vegetables' },
  { id: 'spinach', label: 'Spinach', labelAr: 'سبانخ', category: 'Vegetables' },
  { id: 'carrot', label: 'Carrot', labelAr: 'جزر', category: 'Vegetables' },
  { id: 'beetroot', label: 'Beetroot', labelAr: 'بنجر', category: 'Vegetables' },
  { id: 'green_bean', label: 'Green Bean', labelAr: 'فاصولياء خضراء', category: 'Vegetables' },
  { id: 'peas_veg', label: 'Peas', labelAr: 'بازلاء', category: 'Vegetables' },
  { id: 'melon', label: 'Melon', labelAr: 'شمام', category: 'Vegetables' },
  { id: 'watermelon', label: 'Watermelon', labelAr: 'بطيخ', category: 'Vegetables' },
  { id: 'pumpkin', label: 'Pumpkin', labelAr: 'يقطين', category: 'Vegetables' },
  { id: 'citrus', label: 'Citrus', labelAr: 'حمضيات', category: 'Fruits & Orchards' },
  { id: 'orange', label: 'Orange', labelAr: 'برتقال', category: 'Fruits & Orchards' },
  { id: 'lemon', label: 'Lemon', labelAr: 'ليمون', category: 'Fruits & Orchards' },
  { id: 'mandarin', label: 'Mandarin', labelAr: 'يوسفي', category: 'Fruits & Orchards' },
  { id: 'mango', label: 'Mango', labelAr: 'مانجو', category: 'Fruits & Orchards' },
  { id: 'banana', label: 'Banana', labelAr: 'موز', category: 'Fruits & Orchards' },
  { id: 'grapes', label: 'Grapes', labelAr: 'عنب', category: 'Fruits & Orchards' },
  { id: 'apple', label: 'Apple', labelAr: 'تفاح', category: 'Fruits & Orchards' },
  { id: 'peach', label: 'Peach', labelAr: 'خوخ', category: 'Fruits & Orchards' },
  { id: 'pear', label: 'Pear', labelAr: 'كمثرى', category: 'Fruits & Orchards' },
  { id: 'plum', label: 'Plum', labelAr: 'برقوق', category: 'Fruits & Orchards' },
  { id: 'pomegranate', label: 'Pomegranate', labelAr: 'رمان', category: 'Fruits & Orchards' },
  { id: 'guava', label: 'Guava', labelAr: 'جوافة', category: 'Fruits & Orchards' },
  { id: 'fig', label: 'Fig', labelAr: 'تين', category: 'Fruits & Orchards' },
  { id: 'olive', label: 'Olive', labelAr: 'زيتون', category: 'Fruits & Orchards' },
  { id: 'date_palm', label: 'Date Palm', labelAr: 'نخيل البلح', category: 'Fruits & Orchards' },
  { id: 'avocado', label: 'Avocado', labelAr: 'أفوكادو', category: 'Fruits & Orchards' },
  { id: 'strawberry', label: 'Strawberry', labelAr: 'فراولة', category: 'Fruits & Orchards' },
  { id: 'berseem', label: 'Egyptian Clover / Berseem', labelAr: 'برسيم', category: 'Forage & Fodder' },
  { id: 'alfalfa', label: 'Alfalfa', labelAr: 'فصة', category: 'Forage & Fodder' },
  { id: 'rhodes_grass', label: 'Rhodes Grass', labelAr: 'عشب رودس', category: 'Forage & Fodder' },
  { id: 'fodder_maize', label: 'Fodder Maize', labelAr: 'ذرة علفية', category: 'Forage & Fodder' },
  { id: 'fodder_sorghum', label: 'Fodder Sorghum', labelAr: 'ذرة رفيعة علفية', category: 'Forage & Fodder' },
  { id: 'forage_barley', label: 'Forage Barley', labelAr: 'شعير علف', category: 'Forage & Fodder' },
  { id: 'basil', label: 'Basil', labelAr: 'ريحان', category: 'Spices & Herbs' },
  { id: 'mint', label: 'Mint', labelAr: 'نعناع', category: 'Spices & Herbs' },
  { id: 'coriander', label: 'Coriander', labelAr: 'كزبرة', category: 'Spices & Herbs' },
  { id: 'cumin', label: 'Cumin', labelAr: 'كمون', category: 'Spices & Herbs' },
  { id: 'fennel', label: 'Fennel', labelAr: 'شمر', category: 'Spices & Herbs' },
  { id: 'anise', label: 'Anise', labelAr: 'يانسون', category: 'Spices & Herbs' },
  { id: 'chamomile', label: 'Chamomile', labelAr: 'بابونج', category: 'Spices & Herbs' },
  { id: 'rosemary', label: 'Rosemary', labelAr: 'إكليل الجبل', category: 'Spices & Herbs' },
  { id: 'thyme', label: 'Thyme', labelAr: 'زعتر', category: 'Spices & Herbs' },
  { id: 'hibiscus', label: 'Hibiscus', labelAr: 'كركديه', category: 'Spices & Herbs' },
  { id: 'other', label: 'Other / Custom', labelAr: 'أخرى / مخصص', category: 'Other' },
];

export function cropLabel(id: string | null | undefined, locale: 'en' | 'ar'): string {
  if (!id) return locale === 'ar' ? 'لا يوجد محصول محدد' : 'No crop set';
  const c = CROPS.find(x => x.id === id);
  if (!c) return id;
  return locale === 'ar' ? c.labelAr : c.label;
}

export function categoryLabel(en: string, locale: 'en' | 'ar'): string {
  if (locale === 'en') return en;
  const c = CROP_CATEGORIES.find(x => x.en === en);
  return c ? c.ar : en;
}