import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './style.css'
import './glass.css'
import './workspace.css'
import { StudioDialog } from './studio/StudioDialog'
ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><App /><StudioDialog/></React.StrictMode>)
