'use client';

import { useState } from "react";
import { Briefcase, Menu, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Button } from "./ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuLabel, DropdownMenuTrigger } from "./ui/dropdown-menu";
import { Avatar, AvatarFallback } from "./ui/avatar";
import SignOutButton from "./ui/sign-out-btn";
import { useSession } from "@/lib/auth/auth-client";
import ProfileButton from "./ui/profile-btn";

const navLinks = [
    { href: "/dashboard", label: "Dashboard" },
    { href: "/analytics", label: "Analytics" },
    { href: "/agent", label: "Scout" },
];

export default function Navbar() {
    const { data: session } = useSession();
    const pathname = usePathname();
    const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

    const userMenu = session?.user ? (
        <DropdownMenu>
            <DropdownMenuTrigger render={
                <Button
                    variant="ghost"
                    className="relative h-8 w-8 rounded-full"
                />
            }>
                <Avatar className="h-8 w-8">
                    <AvatarFallback className="bg-primary text-white">
                        {(session.user.name?.[0] ?? "U").toUpperCase()}
                    </AvatarFallback>
                </Avatar>
            </DropdownMenuTrigger>

            <DropdownMenuContent className="w-56" align="end">
                <DropdownMenuGroup>
                    <DropdownMenuLabel className="font-normal">
                        <div className="flex flex-col space-y-1">
                            <p className="text-sm font-medium leading-none">{session.user.name}</p>
                            <p className="text-xs leading-none text-muted-foreground">{session.user.email}</p>
                        </div>
                    </DropdownMenuLabel>
                    <ProfileButton />
                    <SignOutButton />
                </DropdownMenuGroup>
            </DropdownMenuContent>
        </DropdownMenu>
    ) : null;

    return (
        <nav className="relative z-40 border-b border-gray-200 bg-white">
            <div className="container mx-auto flex h-16 items-center justify-between gap-2 px-4">
                <Link
                    href="/"
                    className="flex shrink-0 items-center gap-2"
                    onClick={() => setMobileMenuOpen(false)}
                >
                    <Briefcase className="h-5 w-5 text-primary sm:h-6 sm:w-6" />
                    <span className="text-lg font-semibold text-primary sm:text-xl">KANSCOUT</span>
                </Link>

                {/* Desktop navigation */}
                <div className="hidden items-center gap-2 md:flex lg:gap-4">
                    {session?.user ? (
                        <>
                            {navLinks.map((link) => (
                                <Link key={link.href} href={link.href}>
                                    <Button
                                        variant="ghost"
                                        className={
                                            pathname === link.href
                                                ? "bg-accent text-accent-foreground"
                                                : "text-gray-700 hover:text-black"
                                        }
                                    >
                                        {link.label}
                                    </Button>
                                </Link>
                            ))}
                            {userMenu}
                        </>
                    ) : (
                        <>
                            <Link href="/sign-in">
                                <Button variant="ghost" className="text-gray-700 hover:text-black">Login</Button>
                            </Link>
                            <Link href="/sign-up">
                                <Button className="bg-primary hover:bg-primary/90">Start for free</Button>
                            </Link>
                        </>
                    )}
                </div>

                {/* Mobile controls */}
                <div className="flex items-center gap-2 md:hidden">
                    {userMenu}
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={mobileMenuOpen ? "Close navigation menu" : "Open navigation menu"}
                        aria-expanded={mobileMenuOpen}
                        aria-controls={mobileMenuOpen ? "mobile-nav-menu" : undefined}
                        onClick={() => setMobileMenuOpen((prev) => !prev)}
                    >
                        {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
                    </Button>
                </div>
            </div>

            {/* Collapsible mobile menu */}
            {mobileMenuOpen && (
                <div id="mobile-nav-menu" className="border-t border-gray-200 bg-white md:hidden">
                    <div className="container mx-auto flex flex-col gap-1 px-4 py-3">
                        {session?.user ? (
                            navLinks.map((link) => (
                                <Link
                                    key={link.href}
                                    href={link.href}
                                    onClick={() => setMobileMenuOpen(false)}
                                    className={`rounded-md px-3 py-2.5 text-sm font-medium transition-colors ${
                                        pathname === link.href
                                            ? "bg-accent text-accent-foreground"
                                            : "text-gray-700 hover:bg-gray-100 hover:text-black"
                                    }`}
                                >
                                    {link.label}
                                </Link>
                            ))
                        ) : (
                            <div className="flex flex-col gap-2">
                                <Link href="/sign-in" onClick={() => setMobileMenuOpen(false)}>
                                    <Button variant="ghost" className="w-full justify-center text-gray-700 hover:text-black">
                                        Login
                                    </Button>
                                </Link>
                                <Link href="/sign-up" onClick={() => setMobileMenuOpen(false)}>
                                    <Button className="w-full justify-center bg-primary hover:bg-primary/90">
                                        Start for free
                                    </Button>
                                </Link>
                            </div>
                        )}
                    </div>
                </div>
            )}
        </nav>
    );
}
