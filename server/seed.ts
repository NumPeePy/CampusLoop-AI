import { db, runInTransaction } from './db.ts';
import { getDefaultPlatformSettings, recalculateUserTrustScore } from './helpers.ts';
import { generateShortCode, hashPassword, isDemoEnabled } from './security.ts';
import type { CampusZone, ResourceCondition, SharingMethod } from '../src/shared/types.ts';

export const DEFAULT_PLATFORM_SETTINGS = getDefaultPlatformSettings();

const CATEGORIES: Array<{ name: string; slug: string; desc: string; price: number }> = [
  { name: 'Textbooks', slug: 'textbooks', desc: 'Core curriculum & semester textbooks', price: 780 },
  { name: 'Reference Books', slug: 'reference-books', desc: 'Handbooks, competitive exam guides, and manuals', price: 950 },
  { name: 'Scientific Calculators', slug: 'scientific-calculators', desc: 'Exam-approved scientific & graphing calculators', price: 1350 },
  { name: 'Electronics', slug: 'electronics', desc: 'Multimeters, breadboards, and power supplies', price: 1600 },
  { name: 'Arduino and Microcontrollers', slug: 'arduino-microcontrollers', desc: 'Arduino, ESP32, STM32, and Raspberry Pi boards', price: 1200 },
  { name: 'Sensors and Components', slug: 'sensors-components', desc: 'Ultrasonic, IMU, LiDAR, servo, and actuator kits', price: 650 },
  { name: 'Lab Equipment', slug: 'lab-equipment', desc: 'Lab coats, goggles, glassware, and portable scopes', price: 1450 },
  { name: 'Engineering Drawing Instruments', slug: 'drawing-instruments', desc: 'Drafters, compasses, T-squares, and French curves', price: 890 },
  { name: 'Project Tools', slug: 'project-tools', desc: 'Soldering irons, calipers, crimpers, and toolkits', price: 1100 },
  { name: 'Stationery', slug: 'stationery', desc: 'Graph pads, drafting sheets, and presentation folders', price: 240 },
  { name: 'Notes and Study Material', slug: 'notes-study-material', desc: 'Bound lecture notes and solved lab manuals', price: 180 },
  { name: 'Previous-Year Papers', slug: 'previous-year-papers', desc: 'Compiled end-semester question banks with solutions', price: 150 },
  { name: 'Other Academic Resources', slug: 'other-academic', desc: 'Clickers, tripods, and presentation adapters', price: 600 },
];

export const CATEGORY_IMAGES: Record<string, string> = {
  'Textbooks': '/assets/images/resource_textbooks_1796368008271.jpg',
  'Reference Books': '/assets/images/resource_engineering_handbook_1796730873028.jpg',
  'Scientific Calculators': '/assets/images/resource_calculator_1796368007413.jpg',
  'Electronics': '/assets/images/resource_multimeter_lab_1796368008127.jpg',
  'Arduino and Microcontrollers': '/assets/images/resource_arduino_1796368007488.jpg',
  'Sensors and Components': '/assets/images/resource_sensors_iot_1796540790754.jpg',
  'Lab Equipment': '/assets/images/resource_lab_equipment_1796540789218.jpg',
  'Engineering Drawing Instruments': '/assets/images/resource_drafting_kit_1796368007720.jpg',
  'Project Tools': '/assets/images/resource_project_tools_1796540788591.jpg',
  'Stationery': '/assets/images/resource_stationery_kit_1796540789645.jpg',
  'Notes and Study Material': '/assets/images/resource_study_notes_1796540788037.jpg',
  'Previous-Year Papers': '/assets/images/resource_exam_papers_1796730874922.jpg',
  'Other Academic Resources': '/assets/images/resource_presentation_tech_1796540790985.jpg',
};

export function resolveSeededResourceImage(title: string, categoryName: string): string {
  const t = title.toLowerCase();
  if (categoryName === 'Scientific Calculators') {
    if (t.includes('ti-84') || t.includes('graphing') || t.includes('hp 35s')) {
      return '/assets/images/resource_graphing_calculator_1796730874843.jpg';
    }
    return '/assets/images/resource_calculator_1796368007413.jpg';
  }
  if (categoryName === 'Arduino and Microcontrollers') {
    if (t.includes('esp32') || t.includes('raspberry') || t.includes('stm32')) {
      return '/assets/images/resource_esp32_iot_1796730872881.jpg';
    }
    return '/assets/images/resource_arduino_1796368007488.jpg';
  }
  if (categoryName === 'Electronics') {
    if (t.includes('oscilloscope') || t.includes('logic analyzer') || t.includes('benchtop') || t.includes('power supply')) {
      return '/assets/images/resource_oscilloscope_bench_1796730875172.jpg';
    }
    return '/assets/images/resource_multimeter_lab_1796368008127.jpg';
  }
  if (categoryName === 'Project Tools') {
    if (t.includes('soldering') || t.includes('caliper')) {
      return '/assets/images/resource_soldering_caliper_1796730873693.jpg';
    }
    return '/assets/images/resource_project_tools_1796540788591.jpg';
  }
  if (categoryName === 'Textbooks' || categoryName === 'Reference Books') {
    if (
      t.includes('sedra') ||
      t.includes('shigley') ||
      t.includes('control systems') ||
      t.includes('deep learning') ||
      t.includes('clean code') ||
      t.includes('vlsi')
    ) {
      return '/assets/images/resource_engineering_handbook_1796730873028.jpg';
    }
    return '/assets/images/resource_textbooks_1796368008271.jpg';
  }
  if (categoryName === 'Previous-Year Papers') {
    return '/assets/images/resource_exam_papers_1796730874922.jpg';
  }
  if (categoryName === 'Notes and Study Material') {
    if (t.includes('solved') || t.includes('tutorial')) {
      return '/assets/images/resource_exam_papers_1796730874922.jpg';
    }
    return '/assets/images/resource_study_notes_1796540788037.jpg';
  }
  if (categoryName === 'Sensors and Components') {
    if (t.includes('relay') || t.includes('dht22') || t.includes('air quality')) {
      return '/assets/images/resource_esp32_iot_1796730872881.jpg';
    }
    return '/assets/images/resource_sensors_iot_1796540790754.jpg';
  }
  if (categoryName === 'Lab Equipment') {
    if (t.includes('laser') || t.includes('scope')) {
      return '/assets/images/resource_oscilloscope_bench_1796730875172.jpg';
    }
    return '/assets/images/resource_lab_equipment_1796540789218.jpg';
  }
  if (categoryName === 'Other Academic Resources') {
    if (t.includes('usb-c') || t.includes('hub') || t.includes('clicker')) {
      return '/assets/images/resource_graphing_calculator_1796730874843.jpg';
    }
    return '/assets/images/resource_presentation_tech_1796540790985.jpg';
  }
  return CATEGORY_IMAGES[categoryName] ?? CATEGORY_IMAGES['Other Academic Resources'];
}

const DEPARTMENTS: Array<{ name: string; code: string; zone: CampusZone }> = [
  { name: 'Computer Engineering', code: 'CSE', zone: 'Computer Department' },
  { name: 'Electronics & Communication', code: 'ECE', zone: 'Electronics Department' },
  { name: 'Mechanical Engineering', code: 'MECH', zone: 'Mechanical Block' },
  { name: 'Electrical Engineering', code: 'EEE', zone: 'Central Laboratory' },
  { name: 'Civil Engineering', code: 'CIV', zone: 'Main Library' },
  { name: 'Applied Sciences', code: 'SCI', zone: 'Student Activity Center' },
];

export function ensureCoreTaxonomy(): { collegeId: number; deptIds: number[]; catIds: Record<string, number> } {
  return runInTransaction(() => {
    let college = db.prepare('SELECT id FROM colleges LIMIT 1').get() as { id: number } | undefined;
    if (!college) {
      const res = db
        .prepare('INSERT INTO colleges (name, domain, city) VALUES (?, ?, ?)')
        .run('CampusLoop Institute of Technology', 'campusloop.edu', 'Bengaluru');
      college = { id: Number(res.lastInsertRowid) };
    }

    const deptIds: number[] = [];
    for (const d of DEPARTMENTS) {
      const existing = db
        .prepare('SELECT id FROM departments WHERE college_id = ? AND code = ?')
        .get(college.id, d.code) as { id: number } | undefined;
      if (existing) {
        deptIds.push(existing.id);
      } else {
        const res = db
          .prepare('INSERT INTO departments (college_id, name, code, default_zone) VALUES (?, ?, ?, ?)')
          .run(college.id, d.name, d.code, d.zone);
        deptIds.push(Number(res.lastInsertRowid));
      }
    }

    const catIds: Record<string, number> = {};
    for (const c of CATEGORIES) {
      const existing = db.prepare('SELECT id FROM resource_categories WHERE slug = ?').get(c.slug) as
        | { id: number }
        | undefined;
      if (existing) {
        catIds[c.name] = existing.id;
      } else {
        const res = db
          .prepare(
            'INSERT INTO resource_categories (name, slug, description, reference_price_inr) VALUES (?, ?, ?, ?)'
          )
          .run(c.name, c.slug, c.desc, c.price);
        catIds[c.name] = Number(res.lastInsertRowid);
      }
    }

    return { collegeId: college.id, deptIds, catIds };
  });
}

export function ensureBaseConfigAndSeed(): void {
  const existingSetting = db.prepare('SELECT key FROM admin_settings WHERE key = ?').get('platform_rules');
  if (!existingSetting) {
    db.prepare('INSERT INTO admin_settings (key, value_json) VALUES (?, ?)').run(
      'platform_rules',
      JSON.stringify(getDefaultPlatformSettings())
    );
  }

  ensureCoreTaxonomy();

  const userCount = db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number };
  if (userCount.c === 0 && isDemoEnabled()) {
    seedDemoDataset();
  }

  // Backfill default category product imagery for any existing resources missing images
  const missingImages = db
    .prepare(
      `SELECT r.id, r.title, c.name as category_name
       FROM resources r
       JOIN resource_categories c ON c.id = r.category_id
       WHERE NOT EXISTS (SELECT 1 FROM resource_images ri WHERE ri.resource_id = r.id)`
    )
    .all() as Array<{ id: number; title: string; category_name: string }>;

  if (missingImages.length > 0) {
    const insertMissing = db.prepare(
      'INSERT INTO resource_images (resource_id, image_url, sort_order) VALUES (?, ?, 0)'
    );
    runInTransaction(() => {
      for (const row of missingImages) {
        const img = resolveSeededResourceImage(row.title, row.category_name);
        if (img) {
          insertMissing.run(row.id, img);
        }
      }
    });
  }

  // Idempotently upgrade seeded demo asset imagery so items showcase distinct product photography
  const demoAssetImages = db
    .prepare(
      `SELECT ri.id as image_id, r.title, c.name as category_name, ri.image_url
       FROM resource_images ri
       JOIN resources r ON r.id = ri.resource_id
       JOIN resource_categories c ON c.id = r.category_id
       WHERE r.is_demo = 1 AND ri.sort_order = 0 AND ri.image_url LIKE '/assets/images/%'`
    )
    .all() as Array<{ image_id: number; title: string; category_name: string; image_url: string }>;

  if (demoAssetImages.length > 0) {
    const updateDemoImg = db.prepare('UPDATE resource_images SET image_url = ? WHERE id = ?');
    runInTransaction(() => {
      for (const row of demoAssetImages) {
        const expected = resolveSeededResourceImage(row.title, row.category_name);
        if (expected && row.image_url !== expected) {
          updateDemoImg.run(expected, row.image_id);
        }
      }
    });
  }

  if (isDemoEnabled()) {
    const connCount = db.prepare('SELECT COUNT(*) as c FROM user_connections').get() as { c: number };
    if (connCount.c === 0) {
      const arjun = db.prepare('SELECT id FROM users WHERE email = ?').get('arjun.mehta@campusloop.edu') as
        | { id: number }
        | undefined;
      const priya = db.prepare('SELECT id FROM users WHERE email = ?').get('priya.sharma@campusloop.edu') as
        | { id: number }
        | undefined;
      const rohan = db.prepare('SELECT id FROM users WHERE email = ?').get('rohan.verma@campusloop.edu') as
        | { id: number }
        | undefined;
      if (arjun && priya) {
        db.prepare(`INSERT OR IGNORE INTO user_connections (user_id, connected_user_id, source) VALUES (?, ?, 'qr_scan')`).run(
          arjun.id,
          priya.id
        );
        db.prepare(`INSERT OR IGNORE INTO user_connections (user_id, connected_user_id, source) VALUES (?, ?, 'qr_scan')`).run(
          priya.id,
          arjun.id
        );
      }
      if (arjun && rohan) {
        db.prepare(`INSERT OR IGNORE INTO user_connections (user_id, connected_user_id, source) VALUES (?, ?, 'qr_scan')`).run(
          arjun.id,
          rohan.id
        );
      }
    }
  }
}

export function resetDemoDataset(): void {
  if (!isDemoEnabled()) {
    throw new Error('Demo dataset operations are disabled in this environment.');
  }
  runInTransaction(() => {
    // Delete demo-only records cleanly while keeping real user accounts & real listings intact
    db.exec(`
      DELETE FROM user_connections WHERE user_id IN (SELECT id FROM users WHERE is_demo = 1) OR connected_user_id IN (SELECT id FROM users WHERE is_demo = 1);
      DELETE FROM notifications WHERE user_id IN (SELECT id FROM users WHERE is_demo = 1);
      DELETE FROM messages WHERE sender_id IN (SELECT id FROM users WHERE is_demo = 1);
      DELETE FROM conversations WHERE participant_a_id IN (SELECT id FROM users WHERE is_demo = 1) OR participant_b_id IN (SELECT id FROM users WHERE is_demo = 1);
      DELETE FROM fraud_alerts WHERE is_demo = 1;
      DELETE FROM disputes WHERE is_demo = 1;
      DELETE FROM reports WHERE is_demo = 1;
      DELETE FROM demand_records WHERE is_demo = 1;
      DELETE FROM reviews WHERE is_demo = 1;
      DELETE FROM donations WHERE is_demo = 1;
      DELETE FROM exchanges WHERE initiator_id IN (SELECT id FROM users WHERE is_demo = 1);
      DELETE FROM exchange_proposals WHERE is_demo = 1;
      DELETE FROM qr_tokens WHERE issued_to_user_id IN (SELECT id FROM users WHERE is_demo = 1);
      DELETE FROM transactions WHERE is_demo = 1;
      DELETE FROM borrow_requests WHERE is_demo = 1;
      DELETE FROM resources WHERE is_demo = 1;
      DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE is_demo = 1);
      DELETE FROM users WHERE is_demo = 1;
    `);
  });
  seedDemoDataset();
}

export function seedDemoDataset(): void {
  const demoPassHash = hashPassword('CampusLoop@2026');
  const { collegeId, deptIds, catIds } = ensureCoreTaxonomy();

  runInTransaction(() => {
    const college = { id: collegeId };

    // Core demo accounts + 33 additional campus students (38 accounts total)
    const accounts: Array<{
      name: string;
      email: string;
      studentId: string;
      role: string;
      vStatus: string;
      deptIdx: number;
      year: string;
      trust: number;
      onboarded: number;
      interests: string[];
    }> = [
      {
        name: 'Arjun Mehta',
        email: 'arjun.mehta@campusloop.edu',
        studentId: 'CL-2024-CSE-014',
        role: 'student',
        vStatus: 'verified',
        deptIdx: 0,
        year: '3rd Year',
        trust: 94,
        onboarded: 1,
        interests: ['Algorithms', 'Embedded Systems', 'Calculators'],
      },
      {
        name: 'Priya Sharma',
        email: 'priya.sharma@campusloop.edu',
        studentId: 'CL-2024-ECE-028',
        role: 'student',
        vStatus: 'verified',
        deptIdx: 1,
        year: '3rd Year',
        trust: 92,
        onboarded: 1,
        interests: ['Arduino', 'Signal Processing', 'Lab Equipment'],
      },
      {
        name: 'Riya Patel',
        email: 'riya.patel@campusloop.edu',
        studentId: 'CL-2026-MECH-109',
        role: 'student',
        vStatus: 'pending',
        deptIdx: 2,
        year: '1st Year',
        trust: 70,
        onboarded: 0,
        interests: ['Engineering Drawing', 'CAD', 'Textbooks'],
      },
      {
        name: 'Vikram Nair',
        email: 'vikram.nair@campusloop.edu',
        studentId: 'CL-MOD-002',
        role: 'moderator',
        vStatus: 'verified',
        deptIdx: 3,
        year: 'Staff',
        trust: 98,
        onboarded: 1,
        interests: ['Safety', 'Lab Compliance'],
      },
      {
        name: 'Dr. Kavita Rao',
        email: 'admin@campusloop.edu',
        studentId: 'CL-ADMIN-001',
        role: 'super_admin',
        vStatus: 'verified',
        deptIdx: 0,
        year: 'Faculty Admin',
        trust: 100,
        onboarded: 1,
        interests: ['Campus Governance', 'Sustainability'],
      },
    ];

    const firstNames = [
      'Aarav', 'Ananya', 'Rohan', 'Sneha', 'Kabir', 'Ishita', 'Dev', 'Neha', 'Siddharth', 'Pooja',
      'Karan', 'Meera', 'Aditya', 'Tanvi', 'Nikhil', 'Divya', 'Pranav', 'Shruti', 'Varun', 'Aishwarya',
      'Harsh', 'Kriti', 'Manav', 'Swati', 'Yash', 'Nandini', 'Tushar', 'Sakshi', 'Gaurav', 'Bhavna',
      'Omkar', 'Pallavi', 'Rahul',
    ];
    const lastNames = [
      'Kulkarni', 'Iyer', 'Verma', 'Desai', 'Gupta', 'Joshi', 'Reddy', 'Menon', 'Bose', 'Kapoor',
      'Bhat', 'Agarwal', 'Choudhary', 'Sinha', 'Rastogi', 'Saxena', 'Malhotra', 'Bansal', 'Nair', 'Kaur',
      'Chatterjee', 'Tiwari', 'Mishra', 'Das', 'Srinivasan', 'Rao', 'Pillai', 'Shetty', 'Hegde', 'Kamble',
      'Gokhale', 'Pande', 'Vaidya',
    ];

    for (let i = 0; i < firstNames.length; i++) {
      const fn = firstNames[i];
      const ln = lastNames[i];
      const deptIdx = i % DEPARTMENTS.length;
      const vStatus = i < 29 ? 'verified' : i < 32 ? 'pending' : 'unverified';
      accounts.push({
        name: `${fn} ${ln}`,
        email: `${fn.toLowerCase()}.${ln.toLowerCase()}@campusloop.edu`,
        studentId: `CL-2025-${DEPARTMENTS[deptIdx].code}-${String(200 + i)}`,
        role: 'student',
        vStatus,
        deptIdx,
        year: `${(i % 4) + 1}${['st', 'nd', 'rd', 'th'][i % 4]} Year`,
        trust: vStatus === 'verified' ? 74 + (i % 22) : 70,
        onboarded: vStatus === 'verified' ? 1 : 0,
        interests: ['Textbooks', 'Electronics', 'Calculators'],
      });
    }

    const userIds: number[] = [];
    const insertUser = db.prepare(
      `INSERT INTO users (college_id, department_id, full_name, email, password_hash, role, verification_status, email_verified, onboarding_completed, is_demo)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
    );
    const insertProfile = db.prepare(
      `INSERT INTO user_profiles (user_id, student_id, phone, academic_year, division, preferred_location, academic_interests_json, needed_categories_json, trust_score, bio, public_qr_code)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (let idx = 0; idx < accounts.length; idx++) {
      const a = accounts[idx];
      const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(a.email) as { id: number } | undefined;
      if (existing) {
        userIds.push(existing.id);
        continue;
      }
      const res = insertUser.run(
        college.id,
        deptIds[a.deptIdx],
        a.name,
        a.email,
        demoPassHash,
        a.role,
        a.vStatus,
        a.vStatus === 'unverified' ? 0 : 1,
        a.onboarded
      );
      const uid = Number(res.lastInsertRowid);
      userIds.push(uid);
      insertProfile.run(
        uid,
        a.studentId,
        `+91-98${String(10000000 + idx * 13579).slice(0, 8)}`,
        a.year,
        ['A', 'B', 'C'][idx % 3],
        DEPARTMENTS[a.deptIdx].zone,
        JSON.stringify(a.interests),
        JSON.stringify(['Scientific Calculators', 'Textbooks', 'Arduino and Microcontrollers']),
        a.trust,
        `${a.year} student in ${DEPARTMENTS[a.deptIdx].name}. Active CampusLoop contributor.`,
        `CLID-${generateShortCode(10)}`
      );
    }

    // Seed 56 resources across all 13 categories
    const resourceTemplates: Array<{
      ownerIdx: number;
      title: string;
      cat: string;
      sub: string;
      desc: string;
      cond: ResourceCondition;
      zone: CampusZone;
      days: number;
      method: SharingMethod;
      qty: number;
      tags: string[];
      bundle?: string[];
    }> = [
      {
        ownerIdx: 1,
        title: 'Casio FX-991EX ClassWiz Scientific Calculator',
        cat: 'Scientific Calculators',
        sub: 'Non-Programmable Exam Approved',
        desc: '552 functions, high-resolution natural textbook display, solar + battery powered. Exam-approved for Engineering Mathematics & Control Systems.',
        cond: 'like_new',
        zone: 'Electronics Department',
        days: 7,
        method: 'borrow',
        qty: 2,
        tags: ['casio', 'fx-991ex', 'calculator', 'exam', 'mathematics'],
      },
      {
        ownerIdx: 1,
        title: 'Arduino Uno R3 Starter Kit + Breadboard & Jumpers',
        cat: 'Arduino and Microcontrollers',
        sub: 'AVR Microcontroller Kit',
        desc: 'Genuine Arduino Uno R3 with 830-pin breadboard, USB Type-B cable, resistor pack, and 40 male-to-male jumper wires.',
        cond: 'good',
        zone: 'Electronics Department',
        days: 14,
        method: 'borrow',
        qty: 2,
        tags: ['arduino', 'uno', 'microcontroller', 'breadboard', 'iot'],
      },
      {
        ownerIdx: 0,
        title: 'Introduction to Algorithms (CLRS 3rd Edition)',
        cat: 'Textbooks',
        sub: 'Computer Science Core',
        desc: 'Clean hardcover copy with zero torn pages. Ideal for Algorithms, Data Structures, and interview prep.',
        cond: 'good',
        zone: 'Computer Department',
        days: 14,
        method: 'borrow',
        qty: 1,
        tags: ['clrs', 'algorithms', 'cse', 'textbook'],
      },
      {
        ownerIdx: 5,
        title: 'Engineering Drawing Kit (Complete Precision Bundle)',
        cat: 'Engineering Drawing Instruments',
        sub: 'Drafting Bundle',
        desc: 'Complete first-year drafting bundle with brass bow compass, divider, 30cm aluminium scale, set squares, and 0.5mm/0.7mm mechanical pencils.',
        cond: 'like_new',
        zone: 'Mechanical Block',
        days: 10,
        method: 'borrow',
        qty: 1,
        tags: ['drawing', 'compass', 'drafting', 'bundle', 'mechanical'],
        bundle: ['Precision Bow Compass', '30cm Aluminium Scale', '45/60 Set Squares', '0.5mm & 0.7mm Mechanical Pencils'],
      },
      {
        ownerIdx: 6,
        title: 'Astron Digital Multimeter + 50-Piece Sensor Kit',
        cat: 'Electronics',
        sub: 'Measurement & Diagnostics',
        desc: 'True-RMS handheld digital multimeter with test probes paired with ultrasonic HC-SR04, DHT11, and photoresistor sensor tray.',
        cond: 'good',
        zone: 'Central Laboratory',
        days: 7,
        method: 'borrow',
        qty: 1,
        tags: ['multimeter', 'sensors', 'ultrasonic', 'electronics', 'lab'],
      },
      {
        ownerIdx: 7,
        title: 'Kreyszig Advanced Engineering Mathematics (10th Ed)',
        cat: 'Textbooks',
        sub: 'Applied Mathematics',
        desc: 'Covers Laplace transforms, PDEs, complex analysis, and linear algebra. Essential for Semester 3 & 4 exams.',
        cond: 'good',
        zone: 'Main Library',
        days: 14,
        method: 'borrow',
        qty: 2,
        tags: ['kreyszig', 'mathematics', 'pde', 'laplace'],
      },
      {
        ownerIdx: 8,
        title: 'TI-84 Plus CE Graphing Calculator (Lab Use)',
        cat: 'Scientific Calculators',
        sub: 'Graphing Calculator',
        desc: 'Color-screen graphing calculator with USB charging cable for Signals, Systems, and Numerical Methods assignments.',
        cond: 'like_new',
        zone: 'Computer Department',
        days: 5,
        method: 'borrow',
        qty: 1,
        tags: ['ti-84', 'graphing', 'calculator', 'numerical'],
      },
      {
        ownerIdx: 9,
        title: 'ESP32-WROOM Wi-Fi + BLE IoT Development Pack',
        cat: 'Arduino and Microcontrollers',
        sub: 'Wireless MCU',
        desc: 'Two ESP32 boards with CP2102 USB bridge and OLED I2C 0.96-inch display for hackathon and mini-project builds.',
        cond: 'like_new',
        zone: 'Computer Department',
        days: 14,
        method: 'exchange',
        qty: 1,
        tags: ['esp32', 'iot', 'wifi', 'oled', 'microcontroller'],
      },
      {
        ownerIdx: 10,
        title: 'Cotton Chemistry Lab Coat (Size M) + Safety Goggles',
        cat: 'Lab Equipment',
        sub: 'Protective Gear',
        desc: 'Freshly laundered white lab coat with ANSI-rated splash goggles. Free donation for incoming 1st-year students.',
        cond: 'good',
        zone: 'Central Laboratory',
        days: 14,
        method: 'donate',
        qty: 2,
        tags: ['lab coat', 'goggles', 'safety', 'donation'],
      },
      {
        ownerIdx: 11,
        title: 'GATE & ESE Electronics Previous 15-Year Solved Papers',
        cat: 'Previous-Year Papers',
        sub: 'Competitive Exam Bank',
        desc: 'Topic-wise solved question papers for Analog, Digital, EMFT, and Signals. Clean margin notes.',
        cond: 'good',
        zone: 'Main Library',
        days: 14,
        method: 'donate',
        qty: 1,
        tags: ['gate', 'papers', 'ece', 'solutions'],
      },
    ];

    const extraTitles: Array<{ title: string; cat: string; sub: string; method: SharingMethod; zone: CampusZone }> = [
      { title: 'Casio FX-82MS Scientific Calculator', cat: 'Scientific Calculators', sub: '2-Line Display', method: 'borrow', zone: 'Main Library' },
      { title: 'Raspberry Pi 4 Model B (4GB) + Case & Power Supply', cat: 'Arduino and Microcontrollers', sub: 'Single-Board Computer', method: 'borrow', zone: 'Computer Department' },
      { title: 'MPU-6050 6-Axis Gyro + Servo Motor Pack (SG90 x4)', cat: 'Sensors and Components', sub: 'Robotics Actuators', method: 'borrow', zone: 'Electronics Department' },
      { title: '60W Temperature-Controlled Soldering Station + Stand', cat: 'Project Tools', sub: 'PCB Assembly', method: 'borrow', zone: 'Central Laboratory' },
      { title: 'Digital Vernier Caliper 150mm Stainless Steel', cat: 'Project Tools', sub: 'Precision Metrology', method: 'borrow', zone: 'Mechanical Block' },
      { title: 'Mini Drafter with Clamp & Acrylic Scale', cat: 'Engineering Drawing Instruments', sub: 'Drafting Arm', method: 'exchange', zone: 'Mechanical Block' },
      { title: 'Sedra & Smith Microelectronic Circuits (7th Ed)', cat: 'Reference Books', sub: 'VLSI & Analog', method: 'borrow', zone: 'Electronics Department' },
      { title: 'Operating System Concepts (Silberschatz Dinosaur Book)', cat: 'Textbooks', sub: 'Systems Software', method: 'borrow', zone: 'Computer Department' },
      { title: 'Handwritten DBMS & SQL Complete Semester Notes', cat: 'Notes and Study Material', sub: 'Spiral Bound', method: 'donate', zone: 'Computer Department' },
      { title: 'A2 Engineering Drawing Sheets (Pack of 20) + Tube', cat: 'Stationery', sub: 'Drafting Paper', method: 'donate', zone: 'Main Library' },
      { title: 'Logitech Wireless Presentation Clicker + Laser', cat: 'Other Academic Resources', sub: 'Seminar Aid', method: 'borrow', zone: 'Student Activity Center' },
      { title: 'HC-SR04 Ultrasonic + PIR Motion + Relay Module Bundle', cat: 'Sensors and Components', sub: 'Automation Kit', method: 'borrow', zone: 'Central Laboratory' },
      { title: 'Shigley Mechanical Engineering Design (10th Ed)', cat: 'Reference Books', sub: 'Machine Design', method: 'borrow', zone: 'Mechanical Block' },
      { title: 'Logic Analyzer 8-Channel 24MHz USB Saleae Clone', cat: 'Electronics', sub: 'Digital Debug', method: 'borrow', zone: 'Electronics Department' },
      { title: 'Semester 2 Physics & Chemistry Question Bank', cat: 'Previous-Year Papers', sub: '1st Year Common', method: 'donate', zone: 'Hostel Common Area' },
      { title: 'STM32F4 Nucleo Development Board', cat: 'Arduino and Microcontrollers', sub: 'ARM Cortex-M4', method: 'exchange', zone: 'Electronics Department' },
      { title: 'Scientific Graph Notebook Bundle (5x A4 Pads)', cat: 'Stationery', sub: 'Lab Prep', method: 'donate', zone: 'Main Library' },
      { title: '250ml Borosilicate Titration Kit + Pipette Stand', cat: 'Lab Equipment', sub: 'Chemistry Lab', method: 'borrow', zone: 'Central Laboratory' },
      { title: 'Computer Networks (Tanenbaum 5th Edition)', cat: 'Textbooks', sub: 'Networking', method: 'borrow', zone: 'Computer Department' },
      { title: 'USB-C to HDMI + Ethernet + Dual USB-A Hub', cat: 'Other Academic Resources', sub: 'Project Demo Adapter', method: 'borrow', zone: 'Student Activity Center' },
      { title: 'Precision Screwdriver Set (32 Magnetic Bits)', cat: 'Project Tools', sub: 'Hardware Repair', method: 'borrow', zone: 'Hostel Common Area' },
      { title: 'Control Systems Engineering (Norman Nise)', cat: 'Reference Books', sub: 'Control Theory', method: 'borrow', zone: 'Electronics Department' },
      { title: 'IRFZ44N MOSFET + L298N Motor Driver 5-Pack', cat: 'Sensors and Components', sub: 'Power Electronics', method: 'donate', zone: 'Central Laboratory' },
      { title: 'Thermodynamics: An Engineering Approach (Cengel)', cat: 'Textbooks', sub: 'Thermal Science', method: 'borrow', zone: 'Mechanical Block' },
      { title: 'Solved Data Structures Lab Manual + Viva Guide', cat: 'Notes and Study Material', sub: 'Lab Reference', method: 'borrow', zone: 'Computer Department' },
      { title: 'HP 35s Programmable Scientific Calculator', cat: 'Scientific Calculators', sub: 'RPN / Algebraic', method: 'borrow', zone: 'Mechanical Block' },
      { title: 'Benchtop Breadboard Power Supply + 12V Adapter', cat: 'Electronics', sub: 'Power Rail', method: 'borrow', zone: 'Electronics Department' },
      { title: 'French Curves & Isometric Template Set', cat: 'Engineering Drawing Instruments', sub: 'CAD Manual', method: 'donate', zone: 'Main Library' },
      { title: 'Arduino Mega 2560 + TFT Touch Shield', cat: 'Arduino and Microcontrollers', sub: 'High-IO MCU', method: 'borrow', zone: 'Central Laboratory' },
      { title: '2nd Year Mechanical Strength of Materials PYQs', cat: 'Previous-Year Papers', sub: 'Exam Archive', method: 'donate', zone: 'Mechanical Block' },
      { title: 'Digital Storage Oscilloscope Pocket Probe DSO138', cat: 'Electronics', sub: 'Portable Scope', method: 'borrow', zone: 'Electronics Department' },
      { title: 'Laser Distance Meter 40m (Civil Surveying)', cat: 'Lab Equipment', sub: 'Field Survey', method: 'borrow', zone: 'Main Library' },
      { title: 'Crimping Tool + RJ45 Connectors & Tester', cat: 'Project Tools', sub: 'Network Cabling', method: 'borrow', zone: 'Computer Department' },
      { title: 'Deep Learning (Goodfellow, Bengio, Courville)', cat: 'Reference Books', sub: 'AI / ML Reference', method: 'borrow', zone: 'Computer Department' },
      { title: 'Mechanical Pencils 0.3 / 0.5 / 0.7 Lead Refill Pack', cat: 'Stationery', sub: 'Drafting Leads', method: 'donate', zone: 'Hostel Common Area' },
      { title: 'DHT22 + BMP280 + MQ-135 Air Quality Sensor Pack', cat: 'Sensors and Components', sub: 'Environmental IoT', method: 'borrow', zone: 'Central Laboratory' },
      { title: 'Fluid Mechanics Solved Tutorial Sheets (ME204)', cat: 'Notes and Study Material', sub: 'Printed + Annotated', method: 'donate', zone: 'Mechanical Block' },
      { title: 'Bluetooth Conference Mic for Team Presentations', cat: 'Other Academic Resources', sub: 'Audio Aid', method: 'borrow', zone: 'Student Activity Center' },
      { title: 'Casio FX-991CW Updated Edition Calculator', cat: 'Scientific Calculators', sub: 'Exam Approved', method: 'borrow', zone: 'Central Laboratory' },
      { title: 'Articulated Desk Lamp for Late-Night Lab Bench', cat: 'Other Academic Resources', sub: 'Workstation Aid', method: 'donate', zone: 'Hostel Common Area' },
      { title: 'Linear Algebra and Its Applications (Gilbert Strang)', cat: 'Textbooks', sub: 'Mathematics', method: 'borrow', zone: 'Main Library' },
      { title: 'T-Square 24-inch Acrylic Drafting Ruler', cat: 'Engineering Drawing Instruments', sub: 'Drawing Board', method: 'borrow', zone: 'Mechanical Block' },
      { title: 'Heat Gun + Heat Shrink Tubing Assortment', cat: 'Project Tools', sub: 'Wiring Finish', method: 'borrow', zone: 'Electronics Department' },
      { title: 'Soil Mechanics Sieve Set (Field Kit)', cat: 'Lab Equipment', sub: 'Civil Lab', method: 'borrow', zone: 'Central Laboratory' },
      { title: 'Clean Code (Robert C. Martin)', cat: 'Reference Books', sub: 'Software Engineering', method: 'exchange', zone: 'Computer Department' },
      { title: '2023-2025 End-Sem CSE Question Compendium', cat: 'Previous-Year Papers', sub: 'All Core Subjects', method: 'donate', zone: 'Computer Department' },
    ];

    for (let i = 0; i < extraTitles.length; i++) {
      const e = extraTitles[i];
      resourceTemplates.push({
        ownerIdx: (i + 5) % 28,
        title: e.title,
        cat: e.cat,
        sub: e.sub,
        desc: `Well-maintained ${e.title} available for verified students near ${e.zone}. Checked before every handover.`,
        cond: (['like_new', 'good', 'fair'] as ResourceCondition[])[i % 3],
        zone: e.zone,
        days: 5 + (i % 10),
        method: e.method,
        qty: i % 5 === 0 ? 2 : 1,
        tags: [e.cat.split(' ')[0].toLowerCase(), e.sub.split(' ')[0].toLowerCase(), e.method],
      });
    }

    const resourceIds: number[] = [];
    const insertRes = db.prepare(
      `INSERT INTO resources (owner_id, category_id, title, subcategory, description, condition, status, quantity, available_qty, location, max_borrow_days, sharing_method, special_instructions, views_count, is_bundle, bundle_items_json, expires_at, is_demo)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', '+60 days'), 1)`
    );
    const insertImg = db.prepare('INSERT INTO resource_images (resource_id, image_url, sort_order) VALUES (?, ?, 0)');
    const insertTag = db.prepare('INSERT OR IGNORE INTO resource_tags (resource_id, tag) VALUES (?, ?)');

    for (let i = 0; i < resourceTemplates.length; i++) {
      const r = resourceTemplates[i];
      const ownerId = userIds[r.ownerIdx] ?? userIds[0];
      const catId = catIds[r.cat] ?? Object.values(catIds)[0];
      // Make item #6 (TI-84) borrowed so waitlist can be demonstrated immediately
      const isCurrentlyBorrowed = i === 6;
      const res = insertRes.run(
        ownerId,
        catId,
        r.title,
        r.sub,
        r.desc,
        r.cond,
        isCurrentlyBorrowed ? 'borrowed' : 'available',
        r.qty,
        isCurrentlyBorrowed ? 0 : r.qty,
        r.zone,
        r.days,
        r.method,
        'Please meet at the department foyer during campus hours (9 AM - 6 PM).',
        12 + ((i * 7) % 85),
        r.bundle ? 1 : 0,
        JSON.stringify(r.bundle ?? [])
      );
      const rid = Number(res.lastInsertRowid);
      resourceIds.push(rid);
      const img = resolveSeededResourceImage(r.title, r.cat);
      if (img) {
        insertImg.run(rid, img);
      }
      for (const t of r.tags) {
        insertTag.run(rid, t);
      }
    }

    // Seed Borrow Requests (pending for Arjun & Priya)
    const req1 = db
      .prepare(
        `INSERT INTO borrow_requests (resource_id, requester_id, owner_id, start_date, end_date, intended_use, message, status, is_demo)
         VALUES (?, ?, ?, date('now'), date('now', '+4 days'), ?, ?, 'pending', 1)`
      )
      .run(
        resourceIds[2], // Arjun's CLRS book
        userIds[5],
        userIds[0],
        'Preparing for Algorithms Mid-Sem exam',
        'Hi Arjun, could I borrow CLRS until Friday? I will meet at Computer Dept.'
      );

    const req2 = db
      .prepare(
        `INSERT INTO borrow_requests (resource_id, requester_id, owner_id, start_date, end_date, intended_use, message, status, is_demo)
         VALUES (?, ?, ?, date('now', '+1 day'), date('now', '+3 days'), ?, ?, 'accepted', 1)`
      )
      .run(
        resourceIds[0], // Priya's Casio FX-991EX
        userIds[0], // Arjun borrowing from Priya
        userIds[1],
        'Engineering Mathematics-III quiz tomorrow',
        'Need a reliable non-programmable calculator for tomorrow morning.'
      );

    // Seed Transactions: 1 reserved (ready for QR handover test!), 1 active, 2 completed, 1 overdue
    const txReserved = db
      .prepare(
        `INSERT INTO transactions (tx_code, type, request_id, resource_id, owner_id, borrower_id, quantity, status, borrow_date, due_date, reservation_expires_at, is_demo)
         VALUES (?, 'borrow', ?, ?, ?, ?, 1, 'reserved', date('now'), date('now', '+3 days'), datetime('now', '+24 hours'), 1)`
      )
      .run(`TX-${generateShortCode(6)}`, Number(req2.lastInsertRowid), resourceIds[0], userIds[1], userIds[0]);

    db.prepare(
      `INSERT INTO reservations (resource_id, transaction_id, quantity, starts_at, ends_at, confirmation_deadline, status)
       VALUES (?, ?, 1, date('now'), date('now', '+3 days'), datetime('now', '+24 hours'), 'active')`
    ).run(resourceIds[0], Number(txReserved.lastInsertRowid));

    // Active transaction (Arjun borrowed Multimeter from userIds[6])
    const txActive = db
      .prepare(
        `INSERT INTO transactions (tx_code, type, resource_id, owner_id, borrower_id, quantity, status, borrow_date, due_date, handed_over_at, is_demo)
         VALUES (?, 'borrow', ?, ?, ?, 1, 'active', date('now', '-2 days'), date('now', '+3 days'), datetime('now', '-2 days'), 1)`
      )
      .run(`TX-${generateShortCode(6)}`, resourceIds[4], userIds[6], userIds[0]);

    db.prepare(
      `INSERT INTO transaction_evidence (transaction_id, phase, submitted_by, condition_rating, defects, accessories_included, notes)
       VALUES (?, 'handover', ?, 'good', 'Minor scuff on protective rubber sleeve', '2 test probes + sensor tray', 'Verified working on 5V rail.')`
    ).run(Number(txActive.lastInsertRowid), userIds[6]);

    // Overdue transaction (userIds[7] borrowed TI-84 from userIds[8])
    const txOverdue = db
      .prepare(
        `INSERT INTO transactions (tx_code, type, resource_id, owner_id, borrower_id, quantity, status, borrow_date, due_date, handed_over_at, is_demo)
         VALUES (?, 'borrow', ?, ?, ?, 1, 'active', date('now', '-9 days'), date('now', '-2 days'), datetime('now', '-9 days'), 1)`
      )
      .run(`TX-${generateShortCode(6)}`, resourceIds[6], userIds[8], userIds[7]);

    // Completed transactions + Verified Reviews + Trust History
    for (let k = 0; k < 6; k++) {
      const owner = userIds[(k % 4) + 1];
      const borrower = k === 0 ? userIds[0] : userIds[k + 8];
      const resId = resourceIds[k % 10];
      const txDone = db
        .prepare(
          `INSERT INTO transactions (tx_code, type, resource_id, owner_id, borrower_id, quantity, status, borrow_date, due_date, return_date, handed_over_at, returned_at, is_demo)
           VALUES (?, 'borrow', ?, ?, ?, 1, 'completed', date('now', ?), date('now', ?), date('now', ?), datetime('now', ?), datetime('now', ?), 1)`
        )
        .run(
          `TX-DONE-${100 + k}`,
          resId,
          owner,
          borrower,
          `-${20 + k} days`,
          `-${14 + k} days`,
          `-${15 + k} days`,
          `-${20 + k} days`,
          `-${15 + k} days`
        );
      const txId = Number(txDone.lastInsertRowid);
      db.prepare(
        `INSERT INTO reviews (transaction_id, reviewer_id, reviewee_id, communication, reliability, accuracy, overall, comment, is_demo)
         VALUES (?, ?, ?, 5, 5, 5, 5, ?, 1)`
      ).run(txId, owner, borrower, 'Returned right on time and in clean condition. Great campus peer.');
      db.prepare(
        `INSERT INTO reviews (transaction_id, reviewer_id, reviewee_id, communication, reliability, accuracy, overall, comment, is_demo)
         VALUES (?, ?, ?, 5, 5, 5, 5, ?, 1)`
      ).run(txId, borrower, owner, 'Resource matched description accurately and handover was smooth.');
    }

    // Trust Score History for Arjun
    db.prepare(
      `INSERT INTO trust_score_history (user_id, previous_score, new_score, delta, reason, category)
       VALUES (?, 70, 82, 12, 'Completed first 2 verified on-time returns', 'return'),
              (?, 82, 89, 7, 'Received 5/5 peer review on verified handover', 'rating'),
              (?, 89, 94, 5, 'Consistent campus lending participation', 'activity')`
    ).run(userIds[0], userIds[0], userIds[0]);

    // Favorites, Wishlists, Saved Search, Waitlist
    const wl = db
      .prepare('INSERT INTO wishlists (user_id, name) VALUES (?, ?)')
      .run(userIds[0], 'Mid-Sem Exam Kit');
    db.prepare('INSERT INTO favorites (user_id, resource_id, wishlist_id) VALUES (?, ?, ?)').run(
      userIds[0],
      resourceIds[0],
      Number(wl.lastInsertRowid)
    );
    db.prepare('INSERT INTO favorites (user_id, resource_id, wishlist_id) VALUES (?, ?, ?)').run(
      userIds[0],
      resourceIds[1],
      Number(wl.lastInsertRowid)
    );
    db.prepare('INSERT INTO saved_searches (user_id, label, query_json) VALUES (?, ?, ?)').run(
      userIds[0],
      'Scientific calculators near Electronics Department',
      JSON.stringify({ category: 'Scientific Calculators', location: 'Electronics Department' })
    );
    db.prepare('INSERT INTO waitlists (resource_id, user_id, status) VALUES (?, ?, ?)').run(
      resourceIds[6],
      userIds[0],
      'waiting'
    );

    // Exchange Proposal & Donation
    db.prepare(
      `INSERT INTO exchange_proposals (target_resource_id, proposer_id, owner_id, offered_resource_ids_json, message, status, expires_at, is_demo)
       VALUES (?, ?, ?, ?, ?, 'pending', datetime('now', '+7 days'), 1)`
    ).run(
      resourceIds[7], // ESP32 pack
      userIds[0],
      userIds[9],
      JSON.stringify([resourceIds[2]]),
      'Would you like to swap your ESP32 IoT pack for my CLRS Algorithms textbook for 2 weeks?'
    );

    db.prepare(
      `INSERT INTO donations (resource_id, donor_id, recipient_id, pickup_instructions, acknowledgment, status, is_demo)
       VALUES (?, ?, ?, ?, ?, 'reserved', 1)`
    ).run(
      resourceIds[8],
      userIds[10],
      userIds[2],
      'Collect from Central Laboratory Locker B during lunch break.',
      'Thank you so much for passing on the lab coat!'
    );

    // Conversation & Messages between Arjun & Priya
    const conv = db
      .prepare(
        `INSERT INTO conversations (resource_id, request_id, transaction_id, participant_a_id, participant_b_id)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(resourceIds[0], Number(req2.lastInsertRowid), Number(txReserved.lastInsertRowid), userIds[0], userIds[1]);
    db.prepare('INSERT INTO messages (conversation_id, sender_id, body) VALUES (?, ?, ?)').run(
      Number(conv.lastInsertRowid),
      userIds[1],
      'Hi Arjun! I approved your Casio FX-991EX request. Meet me near Electronics Dept lobby at 10:15 AM for the QR handover.'
    );

    // Notifications for Arjun & Priya
    db.prepare(
      `INSERT INTO notifications (user_id, type, title, body, link_view, link_id)
       VALUES (?, 'request_accepted', 'Borrow request accepted', 'Priya Sharma accepted your request for Casio FX-991EX. Complete QR handover within 24h.', 'activity', ?),
              (?, 'new_request', 'New borrow request', 'A student requested your Introduction to Algorithms textbook.', 'activity', ?),
              (?, 'new_message', 'New message from Priya Sharma', 'Meet me near Electronics Dept lobby at 10:15 AM for the QR handover.', 'messages', ?)`
    ).run(
      userIds[0],
      Number(txReserved.lastInsertRowid),
      userIds[0],
      Number(req1.lastInsertRowid),
      userIds[0],
      Number(conv.lastInsertRowid)
    );

    // Disputes, Reports, Fraud Alerts for Moderator & Admin Portals
    db.prepare(
      `INSERT INTO disputes (case_code, transaction_id, opened_by_id, against_user_id, reason, evidence_json, priority, assigned_moderator_id, status, internal_notes, is_demo)
       VALUES (?, ?, ?, ?, ?, ?, 'high', ?, 'investigating', ?, 1)`
    ).run(
      'CASE-2026-041',
      Number(txOverdue.lastInsertRowid),
      userIds[8],
      userIds[7],
      'Graphing calculator return is 2 days overdue without response.',
      JSON.stringify(['Handover timestamp verified 9 days ago', 'Two automated return reminders sent']),
      userIds[3],
      'Moderator reached out to borrower via campus notice.'
    );

    db.prepare(
      `INSERT INTO reports (case_code, submitted_by_id, subject_type, subject_id, category, reason, priority, assigned_moderator_id, status, is_demo)
       VALUES (?, ?, 'listing', ?, 'Incorrect Description', 'Listing mentions 3rd edition but photo appears to show older syllabus edition.', 'medium', ?, 'open', 1)`
    ).run('REP-2026-019', userIds[9], resourceIds[16], userIds[3]);

    db.prepare(
      `INSERT INTO fraud_alerts (entity_type, entity_id, user_id, risk_score, severity, signals_json, explanation, status, is_demo)
       VALUES ('user', ?, ?, 68, 'high', ?, ?, 'open', 1),
              ('listing', ?, ?, 42, 'medium', ?, ?, 'reviewing', 1)`
    ).run(
      userIds[14],
      userIds[14],
      JSON.stringify(['3 cancellations in 10 days', 'Short-interval duplicate borrow attempts']),
      'Elevated cancellation pattern detected; awaiting moderator review before any account restriction.',
      resourceIds[10],
      userIds[5],
      JSON.stringify(['Similar title posted twice within 1 hour']),
      'Potential duplicate calculator listing flagged for verification.'
    );

    // 7 months of Historical Demand Records per key category for real regression forecasting
    const periods = [
      { date: '2026-06', sem: 'Summer', exam: 0, mult: 0.6 },
      { date: '2026-07', sem: 'Fall', exam: 0, mult: 0.85 },
      { date: '2026-08', sem: 'Fall', exam: 0, mult: 1.0 },
      { date: '2026-09', sem: 'Fall', exam: 1, mult: 1.45 },
      { date: '2026-10', sem: 'Fall', exam: 0, mult: 1.1 },
      { date: '2026-11', sem: 'Fall', exam: 1, mult: 1.65 },
      { date: '2026-12', sem: 'Fall', exam: 1, mult: 1.8 },
    ];
    const demandCatBases: Array<{ name: string; base: number }> = [
      { name: 'Scientific Calculators', base: 24 },
      { name: 'Arduino and Microcontrollers', base: 19 },
      { name: 'Textbooks', base: 31 },
      { name: 'Engineering Drawing Instruments', base: 16 },
      { name: 'Electronics', base: 14 },
    ];
    const insertDemand = db.prepare(
      `INSERT INTO demand_records (category_id, department_id, period_date, semester, is_exam_period, request_count, completed_count, is_demo)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1)`
    );
    for (let cIdx = 0; cIdx < demandCatBases.length; cIdx++) {
      const dc = demandCatBases[cIdx];
      const cid = catIds[dc.name];
      if (!cid) continue;
      for (let pIdx = 0; pIdx < periods.length; pIdx++) {
        const p = periods[pIdx];
        const reqCount = Math.round(dc.base * p.mult + pIdx * 1.5);
        const compCount = Math.round(reqCount * 0.86);
        insertDemand.run(cid, deptIds[cIdx % deptIds.length], p.date, p.sem, p.exam, reqCount, compCount);
      }
    }

    // Announcements
    db.prepare(
      `INSERT INTO announcements (title, body, category, author_id, is_pinned, active)
       VALUES ('End-Semester Calculator & Textbook Sharing Drive', 'Please list unused scientific calculators and core textbooks before finals week to help incoming first-year batches.', 'Sharing Campaign', ?, 1, 1),
              ('QR Handover Verification Reminder', 'Always inspect accessories and record condition checklists before scanning the handover QR code.', 'Policy Update', ?, 0, 1)`
    ).run(userIds[4], userIds[4]);

    // Initial audit entry
    db.prepare(
      `INSERT INTO audit_logs (actor_id, action, target_type, target_id, details_json)
       VALUES (?, 'DEMO_ENVIRONMENT_INITIALIZED', 'system', 1, ?)`
    ).run(userIds[4], JSON.stringify({ studentsSeeded: accounts.length, resourcesSeeded: resourceTemplates.length }));

    // Ensure seeded core accounts have trust_score synced with the canonical trust calculator
    for (const uid of userIds.slice(0, 12)) {
      recalculateUserTrustScore(uid, 'Initial campus trust baseline synchronized', 'activity');
    }
  });
}
