/** Lean trusted-React runtime for the standalone Document Studio package. */

import '@/common/adapter/browser';
import { configService } from '@/common/config/configService';
import { ThemeProvider } from '@renderer/hooks/context/ThemeContext';
import '@renderer/services/i18n';
import '@renderer/styles/arco-override.css';
import '@renderer/styles/tomni-ui.css';
import { ConfigProvider } from '@arco-design/web-react';
import '@arco-design/web-react/es/_util/react-19-adapter';
import '@arco-design/web-react/dist/css/arco.css';
import { resolvePackageArcoLocale } from '@package-apps/shared/packageLocale';
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import 'uno.css';

export type DocumentPackageMountOptions = {
  locale: string;
  onBack: () => void;
  openPackageModule: (packageId: string, moduleId: string) => void;
    openDefaultSurface: (surface: 'ide') => void;
  /** One-use trusted file handoff, never a route/query parameter. */
    initialFilePath?: string;
  initialFileSession?: { sessionRef: string; revision: string; name: string; mode: 'edit'; maxChunkBytes: number };
};

type DocumentPackageComponent = React.ComponentType<{ options: DocumentPackageMountOptions }>;

const DocumentPackageProviders: React.FC<React.PropsWithChildren<{ locale: string }>> = ({ children, locale }) => (
  <ConfigProvider locale={resolvePackageArcoLocale(locale)}>
    <ThemeProvider>{children}</ThemeProvider>
  </ConfigProvider>
);

export const createDocumentPackageMount =
  (PackageApp: DocumentPackageComponent) =>
  (container: HTMLElement, options: DocumentPackageMountOptions): { unmount: () => void } => {
    let root: Root | undefined;
    let disposed = false;

    void configService
      .initialize()
      .catch((_error: unknown): undefined => undefined)
      .finally(() => {
        if (disposed) return;
        root = createRoot(container);
        root.render(
          <DocumentPackageProviders locale={options.locale}>
            <PackageApp options={options} />
          </DocumentPackageProviders>
        );
      });

    return {
      unmount: () => {
        disposed = true;
        root?.unmount();
      },
    };
  };
