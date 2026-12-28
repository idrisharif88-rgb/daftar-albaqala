import { Redirect, Route } from 'react-router-dom';
import { IonApp, IonRouterOutlet, setupIonicReact } from '@ionic/react';
import { IonReactRouter } from '@ionic/react-router';
import { AuthProvider, useAuth } from './lib/auth';
import Login from './pages/Login';
import Accounts from './pages/Accounts';
import Book from './pages/Book';
import Contact from './pages/Contact';
import StaffReports from './pages/StaffReports';
import Ohda from './pages/Ohda';
import ShopNotes from './pages/ShopNotes';
import ErrorLog from './pages/ErrorLog';
import SecurityLog from './pages/SecurityLog';

import '@ionic/react/css/core.css';
import '@ionic/react/css/normalize.css';
import '@ionic/react/css/structure.css';
import '@ionic/react/css/typography.css';
import '@ionic/react/css/padding.css';
import '@ionic/react/css/flex-utils.css';
import '@ionic/react/css/display.css';
/* Night mode: Ionic's dark palette, on while `.ion-palette-dark` is on <html> (main.tsx). */
import '@ionic/react/css/palettes/dark.class.css';
import './theme/variables.css';
import './theme/watcher.css';

setupIonicReact({ mode: 'md' });

const Routes: React.FC = () => {
  const { authed } = useAuth();
  return (
    <IonRouterOutlet>
      <Route exact path="/login">
        {authed ? <Redirect to="/accounts" /> : <Login />}
      </Route>
      <Route exact path="/accounts">
        {authed ? <Accounts /> : <Redirect to="/login" />}
      </Route>
      <Route exact path="/errors">
        {authed ? <ErrorLog /> : <Redirect to="/login" />}
      </Route>
      <Route exact path="/security">
        {authed ? <SecurityLog /> : <Redirect to="/login" />}
      </Route>
      <Route exact path="/accounts/:id">
        {authed ? <Book /> : <Redirect to="/login" />}
      </Route>
      <Route exact path="/accounts/:id/notes">
        {authed ? <ShopNotes /> : <Redirect to="/login" />}
      </Route>
      <Route exact path="/accounts/:id/staff">
        {authed ? <StaffReports /> : <Redirect to="/login" />}
      </Route>
      <Route exact path="/accounts/:id/ohda">
        {authed ? <Ohda /> : <Redirect to="/login" />}
      </Route>
      <Route exact path="/accounts/:id/customers/:cid">
        {authed ? <Contact /> : <Redirect to="/login" />}
      </Route>
      <Route exact path="/">
        <Redirect to={authed ? '/accounts' : '/login'} />
      </Route>
    </IonRouterOutlet>
  );
};

const App: React.FC = () => (
  <IonApp>
    <AuthProvider>
      <IonReactRouter>
        <Routes />
      </IonReactRouter>
    </AuthProvider>
  </IonApp>
);

export default App;
