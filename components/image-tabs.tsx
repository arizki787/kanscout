'use client';

import { Button } from "@/components/ui/button"
import Image from "next/image";
import { useState } from "react";

export default function ImageTabs() {
    const [activeTab, setActiveTab] = useState('organize')
    return (
        <section className="border-t border-gray-200 bg-white py-12 sm:py-16">
            <div className="container mx-auto px-4">
                <div className="mx-auto max-w-6xl">
                    {/* tabs */}
                    <div className="mb-6 flex flex-wrap items-center justify-center gap-2 sm:mb-8 sm:gap-3">
                        <Button
                            onClick={() => setActiveTab('organize')}
                            className={`h-auto rounded-lg px-4 py-2.5 text-xs font-medium transition-colors sm:px-6 sm:py-3 sm:text-sm ${
                                activeTab === 'organize'
                                    ? 'bg-primary text-white hover:bg-primary/90'
                                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                            }`}
                        >
                            Organize Applications
                        </Button>
                        <Button
                            onClick={() => setActiveTab('analytics')}
                            className={`h-auto rounded-lg px-4 py-2.5 text-xs font-medium transition-colors sm:px-6 sm:py-3 sm:text-sm ${
                                activeTab === 'analytics'
                                    ? 'bg-primary text-white hover:bg-primary/90'
                                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                            }`}
                        >
                            Check Analytics
                        </Button>
                        <Button
                            onClick={() => setActiveTab('boards')}
                            className={`h-auto rounded-lg px-4 py-2.5 text-xs font-medium transition-colors sm:px-6 sm:py-3 sm:text-sm ${
                                activeTab === 'boards'
                                    ? 'bg-primary text-white hover:bg-primary/90'
                                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                            }`}
                        >
                            Manage Boards
                        </Button>
                    </div>
                    <div className="relative mx-auto max-w-5xl overflow-hidden rounded-lg border border-gray-200 bg-white shadow-md sm:shadow-xl">
                        {activeTab === 'organize' && (
                            <Image
                                src="/hero-images/hero1.jpg"
                                alt="Kanscout visual Kanban board to organize job applications"
                                width={2592}
                                height={1557}
                                sizes="(max-width: 1024px) 100vw, 1024px"
                                className="block h-auto w-full"
                                priority
                            />
                        )}
                        {activeTab === 'analytics' && (
                            <Image
                                src="/hero-images/hero2.jpg"
                                alt="Kanscout job search analytics and application pipeline charts"
                                width={2616}
                                height={1570}
                                sizes="(max-width: 1024px) 100vw, 1024px"
                                className="block h-auto w-full"
                            />
                        )}
                        {activeTab === 'boards' && (
                            <Image
                                src="/hero-images/hero3.jpg"
                                alt="Kanscout customizable Kanban boards for tracking job stages"
                                width={2712}
                                height={1511}
                                sizes="(max-width: 1024px) 100vw, 1024px"
                                className="block h-auto w-full"
                            />
                        )}
                    </div>
                </div>
            </div>
        </section>
    )
}