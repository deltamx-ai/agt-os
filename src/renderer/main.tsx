import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import SettingsPage from './components/SettingsPage'

const searchParams = new URLSearchParams(window.location.search)
const windowType = searchParams.get('window')

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    {windowType === 'settings' ? <SettingsPage /> : <App />}
  </React.StrictMode>
)
