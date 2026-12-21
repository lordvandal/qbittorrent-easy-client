import '@testing-library/jest-dom/vitest';
import './chromeMock';

// The suite was written against kB/MB/GB; the add-on shows KiB/MiB/GiB unless
// set otherwise, which format.binary.test.ts covers on its own. A flag rather
// than an import: importing format here would load i18n before the tests mock it
(globalThis as { __decimalUnits?: boolean }).__decimalUnits = true;
