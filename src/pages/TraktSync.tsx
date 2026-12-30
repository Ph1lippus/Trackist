import React, { useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

const TraktSync: React.FC = () => {
  const navigate = useNavigate()
  const location = useLocation()

  useEffect(() => {
    navigate(`/Settings/trakt${location.search || ''}`, { replace: true })
  }, [navigate, location.search])

  return null
}

export default TraktSync
