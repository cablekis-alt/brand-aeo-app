import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import Layout from './components/Layout'
import Answers from './pages/Answers'
import Portfolio from './pages/Portfolio'
import { TenantProvider } from './context/TenantContext'
import BrandDiagnosis from './pages/BrandDiagnosis'
import BrandOnboarding from './pages/BrandOnboarding'
import AiReferrals from './pages/AiReferrals'
import CitationGap from './pages/CitationGap'
import CitationSources from './pages/CitationSources'
import Citations from './pages/Citations'
import CompetitorTrends from './pages/CompetitorTrends'
import Dashboard from './pages/Dashboard'
import Eeat from './pages/Eeat'
import GoogleAio from './pages/GoogleAio'
import MeasureStatus from './pages/MeasureStatus'
import MeasureTenant from './pages/MeasureTenant'
import PeriodicReport from './pages/PeriodicReport'
import PublishStatus from './pages/PublishStatus'
import Performance from './pages/Performance'
import BrandFacts from './pages/BrandFacts'
import QuestionBank from './pages/QuestionBank'
import QuestionWinLoss from './pages/QuestionWinLoss'
import QuestionOpportunity from './pages/QuestionOpportunity'
import ContentLibrary from './pages/ContentLibrary'
import GapActions from './pages/GapActions'
import GapAnalysis from './pages/GapAnalysis'
import Ranking from './pages/Ranking'
import SentimentDashboard from './pages/SentimentDashboard'
import SiteDiagnosis from './pages/SiteDiagnosis'
import './App.css'

export default function App() {
  return (
    <TenantProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<Dashboard />} />
            <Route path="answers" element={<Answers />} />
            <Route path="brands" element={<Portfolio />} />
            <Route path="diagnosis" element={<BrandDiagnosis />} />
            <Route path="question-winloss" element={<QuestionWinLoss />} />
            <Route path="gap-analysis" element={<GapAnalysis />} />
            {/* 글 만들기(v0.5.31)는 콘텐츠 생성에 합쳤다(2026-12-15) — 옛 주소로 들어와도 그 화면으로. */}
            <Route path="write" element={<Navigate to="/gap-actions" replace />} />
            <Route path="gap-actions" element={<GapActions />} />
            <Route path="content-library" element={<ContentLibrary />} />
            <Route path="publish-status" element={<PublishStatus />} />
            <Route path="sentiment" element={<SentimentDashboard />} />
            <Route path="site-diagnosis" element={<SiteDiagnosis />} />
            <Route path="questions" element={<QuestionBank />} />
            <Route path="brand-facts" element={<BrandFacts />} />
            <Route path="citations" element={<Citations />} />
            <Route path="citation-sources" element={<CitationSources />} />
            <Route path="citation-gap" element={<CitationGap />} />
            <Route path="question-opportunity" element={<QuestionOpportunity />} />
            <Route path="eeat" element={<Eeat />} />
            <Route path="performance" element={<Performance />} />
            <Route path="ranking" element={<Ranking />} />
            <Route path="competitor-trends" element={<CompetitorTrends />} />
            <Route path="ai-referrals" element={<AiReferrals />} />
            <Route path="report" element={<PeriodicReport />} />
            <Route path="brand-onboarding" element={<BrandOnboarding />} />
            <Route path="measure-tenant" element={<MeasureTenant />} />
            <Route path="measure-status" element={<MeasureStatus />} />
            <Route path="google-aio" element={<GoogleAio />} />
            <Route path="naver-aib" element={<GoogleAio surface="naver" />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </TenantProvider>
  )
}
