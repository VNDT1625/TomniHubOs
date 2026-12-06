import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronRight, Plus, X, Package } from 'lucide-react';
import type { RealtimeCity } from '@/common/types/platform/realtimeContent';
import { packageClient } from '@/renderer/pages/hub/packageClient';
import { useRealtimeSource } from '../services/realtimeClient';
import {
  eligiblePackageRealtimeWidgets,
  readChosenPackageWidgets,
  saveChosenPackageWidgets,
  type ChosenPackageWidget,
  type InstalledRealtimeWidget,
} from './packageWidgetRegistry';

const PackageRealtimeCard: React.FC<{
  definition: InstalledRealtimeWidget;
  collapsed: boolean;
  city: RealtimeCity;
  editing: boolean;
  onCollapse: () => void;
  onRemove: () => void;
}> = ({ definition, collapsed, city, editing, onCollapse, onRemove }) => {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const data = useRealtimeSource(definition.source, definition.source === 'weather' ? city : undefined);
  const path = `/realtime?view=${definition.source}`;
  return (
    <section className='realtime-rail-card' data-source={definition.source} data-status={data.status} data-testid={`package-realtime-widget-${definition.key}`}>
      <div className='realtime-rail-card-header'>
        <button type='button' className='realtime-rail-open' onClick={() => navigate(path)}>
                    <span className='realtime-widget-glyph'><Package size={16} aria-hidden='true'/></span><span className='realtime-widget-label'>{definition.title}</span><ChevronRight size={14} aria-hidden='true'/>
        </button>
        <button
          type='button'
          title={t('news.hub.custom.collapse')}
          aria-label={t('news.hub.custom.collapse')}
          onClick={onCollapse}
        >
          {collapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
        </button>
        {editing && (
          <button type='button' title={t('news.market.remove')} aria-label={t('news.market.remove')} onClick={onRemove}>
            <X size={13} />
          </button>
        )}
      </div>
      {!collapsed && (
        <div className='realtime-rail-card-body'>
          {data.status === 'loading' && <p role='status'>{t('news.refreshing')}</p>}
          {data.error && (
            <p role='status'>
              {t('news.hub.custom.failed')} ({data.error})
            </p>
          )}
          {data.items.slice(0, 3).map((item) => (
            <button
              type='button'
              className='realtime-rail-item'
              key={item.id}
              onClick={() => navigate(`${path}&item=${encodeURIComponent(item.id)}`)}
            >
              <span className='realtime-rail-item-title'>{item.title}</span>
              <span className='realtime-rail-item-value'>
                {item.value === undefined ? item.description : item.value.toLocaleString()}
              </span>
            </button>
          ))}
          {editing && (
            <button
              type='button'
              className='realtime-rail-open'
              onClick={() => navigate(`/store/package/${encodeURIComponent(definition.packageId)}`)}
            >
              {t('news.hub.custom.viewPackage')} ↗
            </button>
          )}
        </div>
      )}
    </section>
  );
};

/** No package code is loaded. Removal/revocation hides cards at the next signed inventory update. */
export const PackageRealtimeWidgets: React.FC<{ editing: boolean; city: RealtimeCity }> = ({ editing, city }) => {
  const { t } = useTranslation();
  const [available, setAvailable] = useState<InstalledRealtimeWidget[]>([]);
  const [chosen, setChosen] = useState<ChosenPackageWidget[]>(readChosenPackageWidgets);
  useEffect(() => {
    let mounted = true;
    const refresh = (): void => {
      void packageClient
        .list({ installedOnly: true })
        .then((listings) => {
          if (mounted) setAvailable(eligiblePackageRealtimeWidgets(listings));
        })
        .catch(() => {
          if (mounted) setAvailable([]); // Fail closed, do not keep stale package permissions.
        });
    };
    refresh();
    const unsubscribe = packageClient.onContributionsChanged(refresh);
    window.addEventListener('tomni-packages-changed', refresh);
    return () => {
      mounted = false;
      unsubscribe();
      window.removeEventListener('tomni-packages-changed', refresh);
    };
  }, []);
  const update = (next: ChosenPackageWidget[]): void => {
    setChosen(next);
    saveChosenPackageWidgets(next);
  };
  const installedByKey = new Map(available.map((item) => [item.key, item]));
  const missing = available.filter((widget) => !chosen.some((choice) => choice.key === widget.key));
  return (
    <div className='realtime-package-widgets' data-testid='realtime-package-widget-host'>
      {editing && missing.length > 0 && (
        <div className='realtime-widget-editor'>
          <strong>{t('news.hub.custom.packageWidgets')}</strong>
          {missing.map((item) => (
            <button
              type='button'
              key={item.key}
              onClick={() => update([...chosen, { key: item.key, collapsed: false }])}
            >
              <Plus size={13} /> {t('news.hub.custom.add')} {item.title}
            </button>
          ))}
        </div>
      )}
      {chosen.map((entry) => {
        const definition = installedByKey.get(entry.key);
        if (!definition) return null;
        return (
          <PackageRealtimeCard
            key={entry.key}
            definition={definition}
            city={city}
            collapsed={entry.collapsed}
            editing={editing}
            onCollapse={() =>
              update(chosen.map((item) => (item.key === entry.key ? { ...item, collapsed: !item.collapsed } : item)))
            }
            onRemove={() => update(chosen.filter((item) => item.key !== entry.key))}
          />
        );
      })}
    </div>
  );
};
