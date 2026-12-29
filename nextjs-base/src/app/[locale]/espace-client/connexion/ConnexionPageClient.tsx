'use client'

import { useState } from 'react'
import { signIn } from 'next-auth/react'
import { useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { loginWithStrapiSession, sessionMatchesEmail } from '@/lib/customer-login-flow'

const schema = z.object({
  email: z.string().email('Email invalide'),
  password: z.string().min(6, 'Mot de passe trop court'),
})

type FormData = z.infer<typeof schema>

export function resolvePostLoginPath(locale: string, fromParam: string | null) {
  const dashboardPath = `/${locale}/espace-client/tableau-de-bord`
  const isSafeFromPath =
    !!fromParam &&
    fromParam.startsWith('/') &&
    !fromParam.startsWith('//') &&
    !fromParam.includes('://') &&
    !fromParam.endsWith('/connexion') &&
    !fromParam.endsWith('/inscription') &&
    !fromParam.endsWith('/mot-de-passe-oublie')

  return isSafeFromPath ? fromParam : dashboardPath
}

async function resetSessionCookies() {
  const response = await fetch('/api/auth/reset-session', {
    method: 'POST',
    credentials: 'same-origin',
  })
  if (!response.ok) throw new Error('Réinitialisation de session impossible')
}

async function createStrapiSession(email: string, password: string) {
  const response = await fetch('/api/auth/strapi-session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ email, password }),
  })

  return response.status
}

async function waitForAuthSession(email: string) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const response = await fetch('/api/auth/session', {
      credentials: 'same-origin',
      cache: 'no-store',
    }).catch(() => null)

    if (response?.ok) {
      const session = (await response.json().catch(() => null)) as {
        user?: { email?: string }
      } | null

      if (sessionMatchesEmail(session, email)) {
        return true
      }
    }

    await new Promise((resolve) => window.setTimeout(resolve, 150))
  }

  return false
}

export function ConnexionPageClient({ locale }: { locale: string }) {
  const searchParams = useSearchParams()
  const [error, setError] = useState<string | null>(null)

  const redirectPath = resolvePostLoginPath(locale, searchParams.get('from'))

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormData>({ resolver: zodResolver(schema) })

  const onSubmit = async (data: FormData) => {
    setError(null)

    const outcome = await loginWithStrapiSession(data.email, data.password, {
      resetSession: resetSessionCookies,
      createSession: createStrapiSession,
      syncSession: email => signIn('credentials', {
        email,
        syncStrapiSession: 'true',
        redirect: false,
      }),
      waitForSession: waitForAuthSession,
    })

    switch (outcome) {
      case 'success':
        window.location.assign(redirectPath)
        break
      case 'invalid-credentials':
        setError('Email ou mot de passe incorrect.')
        break
      case 'rate-limited':
        setError('Trop de tentatives. Réessayez dans quelques minutes.')
        break
      case 'sync-failed':
        setError('Vos identifiants ont été acceptés, mais la session du site n’a pas pu être synchronisée. Réessayez.')
        break
      default:
        setError('La connexion est momentanément indisponible. Réessayez.')
    }
  }

  return (
    <div className="flex items-center justify-center px-4 py-16 sm:px-6 lg:px-8">
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <p className="font-[family-name:var(--font-geist-mono)] text-[11px] uppercase tracking-[0.18em] text-neutral-500">
            Espace client
          </p>
          <h1 className="mt-3 text-3xl font-semibold tracking-[0.01em] text-neutral-900 dark:text-white">
            Heureux de vous revoir
          </h1>
          <p className="mt-2 text-sm text-neutral-500 dark:text-neutral-400">
            Entrez vos identifiants pour accéder à votre compte.
          </p>
        </div>

        <div className="rounded-2xl border border-neutral-200 bg-white p-8 shadow-sm dark:border-neutral-700 dark:bg-neutral-900">
          <form
            onSubmit={handleSubmit(onSubmit)}
            noValidate
            className="space-y-5"
          >
            <div>
              <label
                className="mb-1.5 block font-[family-name:var(--font-geist-mono)] text-[11px] uppercase tracking-[0.12em] text-neutral-600 dark:text-neutral-400"
                htmlFor="email"
              >
                Email
              </label>
              <input
                id="email"
                type="email"
                autoComplete="email"
                {...register('email')}
                className="w-full border border-neutral-300 bg-white px-4 py-3 text-sm text-neutral-900 outline-none transition-colors focus:border-black dark:border-neutral-600 dark:bg-neutral-800 dark:text-white dark:placeholder:text-neutral-500 dark:focus:border-white"
              />
              {errors.email && (
                <p className="mt-1 text-xs text-red-600">
                  {errors.email.message}
                </p>
              )}
            </div>

            <div>
              <label
                className="mb-1.5 block font-[family-name:var(--font-geist-mono)] text-[11px] uppercase tracking-[0.12em] text-neutral-600 dark:text-neutral-400"
                htmlFor="password"
              >
                Mot de passe
              </label>
              <input
                id="password"
                type="password"
                autoComplete="current-password"
                {...register('password')}
                className="w-full border border-neutral-300 bg-white px-4 py-3 text-sm text-neutral-900 outline-none transition-colors focus:border-black dark:border-neutral-600 dark:bg-neutral-800 dark:text-white dark:focus:border-white"
              />
              {errors.password && (
                <p className="mt-1 text-xs text-red-600">
                  {errors.password.message}
                </p>
              )}
            </div>

            {error && (
              <p
                className="border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
                role="alert"
              >
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full border border-black bg-black px-4 py-3 font-[family-name:var(--font-geist-mono)] text-[12px] font-semibold uppercase tracking-[0.1em] text-white transition-colors hover:bg-neutral-900 disabled:cursor-not-allowed disabled:opacity-60 dark:border-white dark:bg-white dark:text-black dark:hover:bg-neutral-200"
            >
              {isSubmitting ? 'Connexion…' : 'Se connecter'}
            </button>
          </form>

          <div className="mt-6 space-y-3 text-center text-sm text-neutral-500 dark:text-neutral-400">
            <p>
              <Link
                href={`/${locale}/espace-client/mot-de-passe-oublie`}
                className="font-[family-name:var(--font-geist-mono)] text-[11px] uppercase tracking-[0.1em] text-neutral-800 transition-colors hover:text-black dark:text-neutral-200 dark:hover:text-white"
              >
                Mot de passe oublié ?
              </Link>
            </p>
            <p>
              Pas encore de compte ?{' '}
              <Link
                href={`/${locale}/espace-client/inscription`}
                className="font-semibold text-neutral-900 underline decoration-neutral-300 underline-offset-4 transition-colors hover:text-black dark:text-white dark:decoration-neutral-600 dark:hover:text-neutral-300"
              >
                Créer un compte
              </Link>
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}
