import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Calculator,
  Cpu,
  FileText,
  FlaskConical,
  Layers,
  Package,
  PencilRuler,
  Radio,
  Wrench,
} from 'lucide-react';

export function CategoryIcon({ category, className = 'w-8 h-8' }: { category: string; className?: string }) {
  const c = category.toLowerCase();
  if (c.includes('calc')) return <Calculator className={className} />;
  if (c.includes('arduino') || c.includes('micro')) return <Cpu className={className} />;
  if (c.includes('sensor')) return <Radio className={className} />;
  if (c.includes('draw')) return <PencilRuler className={className} />;
  if (c.includes('lab')) return <FlaskConical className={className} />;
  if (c.includes('tool')) return <Wrench className={className} />;
  if (c.includes('paper') || c.includes('note')) return <FileText className={className} />;
  if (c.includes('book')) return <BookOpen className={className} />;
  if (c.includes('electron')) return <Layers className={className} />;
  return <Package className={className} />;
}

export const DEFAULT_CATEGORY_IMAGES: Record<string, string> = {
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

export function ResourceImage({
  src,
  alt,
  category,
  className = 'w-full h-44 object-cover',
  compact,
}: {
  src?: string | null;
  alt: string;
  category: string;
  className?: string;
  compact?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [src, category]);
  const isCompact = compact ?? /\bw-(10|11|12|14|16)\b/.test(className);
  const effectiveSrc =
    src && src.trim().length > 0
      ? src
      : DEFAULT_CATEGORY_IMAGES[category] ?? DEFAULT_CATEGORY_IMAGES['Other Academic Resources'];

  if (effectiveSrc && !failed) {
    return (
      <img
        src={effectiveSrc}
        alt={alt}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={className}
      />
    );
  }

  if (isCompact) {
    return (
      <div
        className={`${className} bg-slate-100 flex items-center justify-center text-indigo-800/75`}
        aria-label={alt}
      >
        <CategoryIcon category={category} className="w-5 h-5 stroke-[1.75]" />
      </div>
    );
  }

  return (
    <div
      className={`${className} bg-slate-100 border-b border-slate-200 flex flex-col items-center justify-center gap-2 px-4 text-center text-slate-500`}
      aria-label={alt}
    >
      <CategoryIcon category={category} className="w-8 h-8 text-indigo-800/70 stroke-[1.5]" />
      <span className="text-xs font-medium text-slate-600 line-clamp-1">{category}</span>
    </div>
  );
}
