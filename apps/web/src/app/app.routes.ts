import { Routes } from '@angular/router';

export const routes: Routes = [
  {
    path: '',
    title: "Vue d'ensemble · VitaLink",
    loadComponent: () => import('./pages/dashboard/dashboard.page').then((m) => m.DashboardPage),
  },
  {
    path: 'patients/:deviceId',
    title: 'Détail patient · VitaLink',
    loadComponent: () => import('./pages/patient/patient.page').then((m) => m.PatientPage),
  },
  { path: '**', redirectTo: '' },
];
