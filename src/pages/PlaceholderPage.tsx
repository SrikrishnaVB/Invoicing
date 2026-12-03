import type { LucideIcon } from 'lucide-react';

interface PlaceholderPageProps {
  title: string;
  description: string;
  icon: LucideIcon;
  plannedItems: string[];
}

export function PlaceholderPage({
  title,
  description,
  icon: Icon,
  plannedItems,
}: PlaceholderPageProps) {
  return (
    <div className="card placeholder-card">
      <div className="placeholder-icon" aria-hidden="true">
        <Icon size={24} />
      </div>
      <h2>{title}</h2>
      <p>{description}</p>
      <ul className="planned-list">
        {plannedItems.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}
