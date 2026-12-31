export const SUPABASE_URL = "https://fzqekpjnkhhdsacdxwhk.supabase.co";
export const SUPABASE_KEY = "sb_publishable_T6aErfEdaKPEM-IpudnUCw_b-eLfi7J";

export const MATERIAL_STATUSES = {
  active: { label: "Active", color: "#0a84ff" },
  planned: { label: "Planned", color: "#8e8e93" },
  completed: { label: "Completed", color: "#30d158" },
  dropped: { label: "Dropped", color: "#ff453a" },
};

export const GYM_EXERCISES = {
  Chest: [
    "Flat Barbell Press",
    "Barbell Incline Press",
    "Dips",
    "Flat Dumbbell Chest Press",
    "Incline Dumbbell Chest Press",
    "Push Ups",
    "Chest Fly",
    "Cable Fly",
  ],
  Back: [
    "Pull-Ups",
    "Barbell Rows",
    "Deadlifts",
    "Seated Cable Rows",
    "Lat Pulldowns",
    "T-Bar Row",
    "ISO Lat Pull Down",
    "Pull-Up Assist",
  ],
  Legs: [
    "Deadlift",
    "Leg Extension",
    "Hip Thrust",
    "Romanian Deadlift",
    "Walking Lunges",
    "Back Squat",
    "Leg Press",
    "Leg Curl",
    "Calf Raises",
  ],
  Shoulders: [
    "Barbell Standing Press",
    "Seated Dumbbell Press",
    "Front Raises",
    "Shoulder Press Machine",
  ],
  Biceps: [
    "Barbell Biceps Curl",
    "Incline Biceps Curl",
    "Concentration Curl",
    "Hammer Curl",
    "Preacher Curl",
  ],
  Triceps: [
    "Triceps Dips",
    "Overhead Triceps Extension",
    "Skull Crushers",
    "Cable Pushdowns",
    "Grip Pushowns",
  ],
  Core: [
    "Crunches",
    "Plank",
    "Knee To Elbow",
    "Leg Raises",
    "Mountain Climbers",
    "Hanging Leg Raises",
    "Russian Twists",
  ],
  Cardio: ["Run", "Bicycle"],
};

export const ALL_GYM_EXERCISES = Object.entries(GYM_EXERCISES).flatMap(([group, list]) =>
  list.map((name) => ({ group, name }))
);

export const CATEGORIES = {
  gym: {
    label: "Gym",
    color: "#ff453a",
    hasMaterials: false,
    fields: [
      { key: "duration_min", label: "Duration (min)", type: "number", required: true, min: 1, placeholder: "90" },
      {
        key: "muscles",
        label: "Muscle groups",
        type: "chips",
        options: ["Chest", "Back", "Legs", "Shoulders", "Biceps", "Triceps", "Core", "Cardio"],
      },
    ],
  },
  running: {
    label: "Running",
    color: "#30d158",
    hasMaterials: false,
    fields: [
      { key: "distance_km", label: "Distance (km)", type: "number", required: true, min: 0.1, step: 0.1, placeholder: "5.0" },
      { key: "duration_min", label: "Duration (min, optional)", type: "number", min: 1, placeholder: "30" },
    ],
  },
  hiking: {
    label: "Hiking",
    color: "#ff9f0a",
    hasMaterials: false,
    fields: [
      { key: "summit", label: "Summit / peak (optional)", type: "text", placeholder: "e.g. Babia Góra" },
      { key: "country", label: "Country (optional)", type: "text", placeholder: "e.g. Poland, Kyrgyzstan" },
      { key: "distance_km", label: "Distance (km, optional)", type: "number", min: 0.1, step: 0.1, placeholder: "12.5" },
      { key: "duration_min", label: "Duration (min, optional)", type: "number", min: 1, placeholder: "180" },
    ],
  },
  other_sports: {
    label: "Other Sports",
    color: "#2dd4bf",
    hasMaterials: false,
    subcategories: {
      yoga: {
        label: "Yoga",
        fields: [
          { key: "yoga_type", label: "Yoga type (optional)", type: "text", placeholder: "e.g. Vinyasa, Hatha, Yin, Stretching" },
          { key: "duration_min", label: "Duration (min)", type: "number", required: true, min: 1, placeholder: "45" },
        ],
      },
      swimming: {
        label: "Swimming",
        fields: [
          { key: "distance_m", label: "Distance (m, optional)", type: "number", min: 0, step: 25, placeholder: "1000" },
          { key: "laps", label: "Laps / lengths (optional)", type: "number", min: 0, placeholder: "40" },
          { key: "stroke", label: "Style / stroke (optional)", type: "text", placeholder: "e.g. Freestyle, Breaststroke" },
          { key: "duration_min", label: "Duration (min)", type: "number", required: true, min: 1, placeholder: "45" },
        ],
      },
      climbing: {
        label: "Climbing",
        fields: [
          { key: "climb_style", label: "Style (optional)", type: "text", placeholder: "e.g. Bouldering, Lead, Top-rope" },
          { key: "max_grade", label: "Max grade (optional)", type: "text", placeholder: "e.g. 6a+, V4" },
          { key: "routes_count", label: "Routes / boulders (optional)", type: "number", min: 0, placeholder: "12" },
          { key: "duration_min", label: "Duration (min)", type: "number", required: true, min: 1, placeholder: "90" },
        ],
      },
      squash: {
        label: "Squash",
        fields: [
          { key: "opponent", label: "Opponent (optional)", type: "text", placeholder: "e.g. Adam" },
          { key: "score", label: "Result / score (optional)", type: "text", placeholder: "e.g. 3–1" },
          { key: "duration_min", label: "Duration (min)", type: "number", required: true, min: 1, placeholder: "60" },
        ],
      },
      rollerblading: {
        label: "Rollerblading",
        fields: [
          { key: "distance_km", label: "Distance (km, optional)", type: "number", min: 0.1, step: 0.1, placeholder: "8.5" },
          { key: "duration_min", label: "Duration (min)", type: "number", required: true, min: 1, placeholder: "45" },
        ],
      },
      ice_skating: {
        label: "Ice Skating",
        fields: [
          { key: "place", label: "Rink / place (optional)", type: "text", placeholder: "e.g. Jantor" },
          { key: "duration_min", label: "Duration (min)", type: "number", required: true, min: 1, placeholder: "60" },
        ],
      },
      other: {
        label: "Other",
        fields: [
          { key: "sport_name", label: "Sport name", type: "text", required: true, placeholder: "e.g. Badminton, Cycling, Tennis" },
          { key: "distance_km", label: "Distance (km, optional)", type: "number", min: 0.1, step: 0.1, placeholder: "10" },
          { key: "duration_min", label: "Duration (min)", type: "number", required: true, min: 1, placeholder: "60" },
        ],
      },
    },
  },
  language: {
    label: "Language",
    color: "#64d2ff",
    hasMaterials: false,
    fields: [
      { key: "duration_min", label: "Duration (min)", type: "number", required: true, min: 1, placeholder: "20" },
      { key: "language_name", label: "Language (optional)", type: "text", placeholder: "e.g. Russian, German" },
    ],
  },
  books: {
    label: "Books",
    color: "#0a84ff",
    hasMaterials: true,
    subcategories: {
      book: {
        label: "Book",
        sources: ["Owned", "Library", "E-book", "Borrowed", "Other"],
        fields: [
          { key: "title", label: "Title", type: "text", placeholder: "e.g. Lalka" },
          { key: "pages", label: "Pages read", type: "number", required: true, min: 1, placeholder: "35" },
          { key: "duration_min", label: "Duration (min)", type: "number", required: true, min: 1, placeholder: "45" },
        ],
      },
      audiobook: {
        label: "Audiobook",
        sources: ["Audible", "Storytel", "Legimi", "Spotify", "Library", "Other"],
        fields: [
          { key: "title", label: "Title", type: "text", placeholder: "e.g. 27 śmierci Toby'ego Obeda" },
          { key: "duration_min", label: "Duration (min)", type: "number", required: true, min: 1, placeholder: "40" },
        ],
      },
    },
  },
  film: {
    label: "Film",
    color: "#ff375f",
    hasMaterials: true,
    subcategories: {
      movie: {
        label: "Movie",
        sources: ["Cinema", "Streaming", "DVD / Blu-ray", "TV", "Other"],
        fields: [
          { key: "title", label: "Title", type: "text", placeholder: "e.g. Psycho" },
          { key: "duration_min", label: "Duration (min, optional)", type: "number", min: 1, placeholder: "109" },
        ],
      },
      short_film: {
        label: "Short film",
        sources: ["YouTube", "Streaming", "Festival", "DVD / Blu-ray", "Other"],
        fields: [
          { key: "title", label: "Title", type: "text", placeholder: "e.g. Talking Heads" },
          { key: "duration_min", label: "Duration (min, optional)", type: "number", min: 1, placeholder: "15" },
        ],
      },
      series: {
        label: "Series",
        sources: ["Streaming", "TV", "DVD / Blu-ray", "Other"],
        fields: [
          { key: "title", label: "Series / episode", type: "text", placeholder: "e.g. Breaking Bad S1E1" },
          { key: "duration_min", label: "Duration (min, optional)", type: "number", min: 1, placeholder: "58" },
        ],
      },
    },
  },
  projects: {
    label: "Projects",
    color: "#bf5af2",
    hasMaterials: true,
    subcategories: {
      project: {
        label: "Project",
        sources: [],
        fields: [
          { key: "topic", label: "Project / task", type: "text", placeholder: "e.g. Brake Light PCB, Dungeon Explorer" },
          { key: "duration_min", label: "Duration (min)", type: "number", required: true, min: 1, placeholder: "60" },
        ],
      },
    },
  },
  travel: {
    label: "Travel",
    color: "#7d7aff",
    hasMaterials: true,
    subcategories: {
      museum: {
        label: "Museum",
        sources: [],
        fields: [
          { key: "title", label: "Museum name", type: "text", required: true, placeholder: "e.g. Prado Museum" },
          { key: "street", label: "Street (optional)", type: "text", placeholder: "e.g. C. de Ruiz de Alarcón, 23" },
          { key: "city", label: "City (optional)", type: "text", placeholder: "e.g. Madrid" },
          { key: "country", label: "Country (optional)", type: "text", placeholder: "e.g. Spain" },
          { key: "ticket_price_pln", label: "Ticket price (PLN, optional)", type: "number", min: 0, step: 0.01, placeholder: "0 or blank = Free" },
          { key: "duration_min", label: "Duration (min, optional)", type: "number", min: 1, placeholder: "90" },
        ],
      },
    },
  },
  achievement: {
    label: "Bigger Achievements",
    color: "#ffd60a",
    hasMaterials: false,
    fields: [
      { key: "title", label: "Achievement", type: "text", required: true, placeholder: "e.g. Great Wall of China, Passed CAE" },
      { key: "location", label: "Place / context (optional)", type: "text", placeholder: "e.g. Beijing, Cambridge English" },
      { key: "tag", label: "Label (optional)", type: "text", placeholder: "e.g. Exam, Travel, Life milestone" },
    ],
  },
};

export function normalizeCategoryKey(key) {
  if (key === "reading") return "books";
  if (key === "movies") return "film";
  if (key === "yoga") return "other_sports";
  return key;
}

export function getEffectiveSubcategory(entry) {
  if (!entry) return null;
  if (entry.subcategory) return entry.subcategory;
  if (entry.category === "yoga") return "yoga";
  return null;
}

export function getCategoryConfig(key) {
  const normalized = normalizeCategoryKey(key);
  return CATEGORIES[normalized] || { label: key, color: "#8e8e93", hasMaterials: false, fields: [] };
}

export function getSubcategoryLabel(categoryKey, subKey) {
  if (!subKey) return "";
  const cat = getCategoryConfig(categoryKey);
  return cat.subcategories?.[subKey]?.label || subKey.replaceAll("_", " ");
}